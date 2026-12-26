import { isFields, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Core } from "./core.js";
import { isMetadata } from "./metadata.js";
import type { Conversation } from "./records.js";
import type { Talk } from "./talk.js";

const hostLimit = 120_000;
const basicFeatures = ["close", "setTitle", "getContext"];
const hostFeatures = ["hostApi", "sendMessage", "setConversationMetadata"];

/** A function that the page offers to panels in the conversation. */
export type HostMethod = (
  args: Value,
  answer: (error: Value, result?: Value) => void
) => void;
export interface HostApi {
  methods: ReadonlyMap<string, HostMethod>;
  /** Hosts whose panels may call the functions. */
  hosts: readonly string[];
}
class PanelError extends Error {
  override name = "PanelError";
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export interface PanelSetup {
  url: string;
  conversation: Conversation;
  messageId: string;
  onClose: () => void;
  onTitle: (title: string) => void;
}

/** Decide whether a panel may use the functions of the page. */
const mayCall = ({ host, pathname, protocol }: URL, hosts: readonly string[]) =>
  protocol === "https:" &&
  ((host === "static.zdassets.com" && pathname.startsWith("/widget-apps/")) ||
    hosts.some((entry) => entry.toLowerCase() === host.toLowerCase()));

/** Answer the messages that a panel sends from its frame. */
export const createExtensions = (core: Core, talk: Talk) => {
  let api: HostApi = { hosts: [], methods: new Map() };
  const canHost = () =>
    core.config.features.app_builder_ai_agent_apps === true ||
    core.config.features.appBuilderAiAgentApps === true;

  const callHost = async (args: Fields, url: URL) => {
    const name = textOf(args.method) ?? "";
    const method = api.methods.get(name);
    if (!mayCall(url, api.hosts)) {
      throw new PanelError("HOST_API_FORBIDDEN", "This panel may not do that.");
    }
    if (!method) {
      throw new PanelError("HOST_API_NOT_FOUND", `No function ${name}.`);
    }
    const { promise, reject, resolve } = Promise.withResolvers<Value>();
    const timer = setTimeout(
      () => reject(new PanelError("HOST_API_TIMEOUT", "No answer in time.")),
      hostLimit
    );
    try {
      method(args.args, (problem, result) => {
        if (problem) {
          reject(new PanelError("HOST_API_ERROR", String(problem)));
        } else {
          resolve(result);
        }
      });
      return { result: await promise };
    } catch (error) {
      throw error instanceof PanelError
        ? error
        : new PanelError("HOST_API_ERROR", String(error));
    } finally {
      clearTimeout(timer);
    }
  };
  const run = async (
    type: string,
    args: Fields,
    setup: PanelSetup
  ): Promise<Fields> => {
    const { conversation, messageId, url } = setup;
    if (
      [
        "EXECUTE_HOST_API",
        "SEND_MESSAGE",
        "SET_CONVERSATION_METADATA",
      ].includes(type) &&
      !canHost()
    ) {
      throw new PanelError(
        "HOST_API_FORBIDDEN",
        "This account does not allow it."
      );
    }
    switch (type) {
      case "HANDSHAKE": {
        return {
          features: [...basicFeatures, ...(canHost() ? hostFeatures : [])],
          hostApis: canHost() ? [...api.methods.keys()] : [],
          version: 1,
        };
      }
      case "CLOSE_WEBVIEW": {
        setup.onClose();
        return {};
      }
      case "SET_TITLE": {
        if (!isText(args.title)) {
          throw new PanelError("TITLE_ERROR", "The title must be a text.");
        }
        setup.onTitle(args.title);
        return {};
      }
      case "GET_CONTEXT": {
        try {
          const context = await talk.webviewContext(conversation.id, messageId);
          if (!textOf(context.token)) {
            throw new Error("No token");
          }
          return context;
        } catch {
          throw new PanelError(
            "CONTEXT_ERROR",
            "The context is not available."
          );
        }
      }
      case "EXECUTE_HOST_API": {
        return await callHost(args, new URL(url));
      }
      case "SEND_MESSAGE": {
        const text = textOf(args.text)?.trim();
        const metadata = isMetadata(args.metadata) ? args.metadata : {};
        if (!text) {
          throw new PanelError("SEND_MESSAGE_ERROR", "The message is empty.");
        }
        try {
          await talk.send(conversation, { metadata, text, type: "text" });
          return {};
        } catch {
          throw new PanelError(
            "SEND_MESSAGE_ERROR",
            "The message was not sent."
          );
        }
      }
      case "SET_CONVERSATION_METADATA": {
        if (!isMetadata(args.metadata)) {
          throw new PanelError(
            "SET_METADATA_ERROR",
            "The metadata is not valid."
          );
        }
        core.state.metadata = { ...core.state.metadata, ...args.metadata };
        return {};
      }
      default: {
        throw new PanelError("WEBVIEW_ERROR", `Unknown message ${type}.`);
      }
    }
  };
  return {
    /** Listen to one frame until the signal ends. */
    attach(frame: HTMLIFrameElement, setup: PanelSetup, signal: AbortSignal) {
      const { origin } = new URL(setup.url);
      window.addEventListener(
        "message",
        async ({ data, origin: sender, source }: MessageEvent<Value>) => {
          if (
            source !== frame.contentWindow ||
            sender !== origin ||
            !isFields(data)
          ) {
            return;
          }
          const { args, id, protocolVersion = 1, type } = data;
          if (!isText(type)) {
            return;
          }
          const input = isFields(args) ? args : data;
          let reply: Fields;
          try {
            reply = {
              args: await run(type, input, setup),
              hasSucceeded: true,
            };
          } catch (error) {
            const failure =
              error instanceof PanelError
                ? error
                : new PanelError("WEBVIEW_ERROR", String(error));
            reply = {
              args: { code: failure.code, message: failure.message },
              hasSucceeded: false,
            };
          }
          frame.contentWindow?.postMessage(
            { id, protocolVersion, ...reply },
            origin
          );
        },
        { signal }
      );
    },
    setApi(next: HostApi) {
      api = next;
    },
  };
};
export type Extensions = ReturnType<typeof createExtensions>;

/** Hosts from a page setting. They may be bare hosts or origins. */
export const hostsOf = (value: Value) =>
  listOf(value)
    .filter(isText)
    .map((host) => (host.startsWith("https://") ? host : `https://${host}`))
    .filter((address) => URL.canParse(address))
    .map((address) => new URL(address).host);
