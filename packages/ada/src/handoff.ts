import { pause, quietly } from "@ownside/core/async";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { zendeskChatPlatform } from "./file-rules.js";
import type { Context } from "./state.js";
import type { ZendeskFile } from "./zendesk-chat.js";

/** A chat with an agent that runs through the SDK of another service. */
export interface ZendeskBridge {
  event: (name: string, data: Fields) => void;
  sendFile: (file: File) => Promise<ZendeskFile | undefined>;
  sendText: (text: string) => void;
  stop: () => void;
  typing: (active: boolean) => void;
}

const idle = 1000;
const tries = { count: 10, delay: 1000, growth: 1.5, limit: 60_000 };
const passing = new Set([0, 408, 429, 503, 504]);

/** Tell the service about the visitor while an agent has the chat, or while one is awaited. */
export const createHandoff = (context: Context, zendesk?: ZendeskBridge) => {
  const { changed, scope, session, state, thread, wire } = context;
  let typing = createScope();
  let isTyping = false;
  let operation = 0;
  scope.add(() => typing.dispose());

  const tell = (kind: "end" | "start") => {
    isTyping = kind === "start";
    wire.call("webhooks/live/", {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      json: {
        type: `chatter_typing_${kind}`,
        by: session.current?.token ?? "",
      },
      method: "POST",
    });
    if (state.platform === zendeskChatPlatform) {
      zendesk?.typing(isTyping);
    }
  };
  const stopTyping = () => {
    typing.dispose();
    if (isTyping) {
      tell("end");
    }
  };

  /** Brief failures are common while agents change, so the call is repeated for a while. */
  const request = async (kind: "cancel" | "retry", transfer?: string) => {
    operation += 1;
    const current = operation;
    for (let attempt = 0; attempt < tries.count; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- A new try waits for the one before it.
      const answer = await wire.call(`message/live_chat/${kind}/`, {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        json: compact({
          chatter_token: session.current?.token,
          chat_session: thread.id,
          transfer_id: transfer || undefined,
        }),
        method: "POST",
        timeout: 15_000,
      });
      if (current !== operation) {
        return;
      }
      if (answer.ok || (kind === "cancel" && answer.status === 400)) {
        return true;
      }
      if (!passing.has(answer.status)) {
        return false;
      }
      const delay = tries.delay * tries.growth ** (attempt + 1);
      // oxlint-disable-next-line no-await-in-loop -- The delay lies between two tries.
      await quietly(
        pause(wire.signal, Math.random() * Math.min(delay, tries.limit))
      );
      if (!scope.active) {
        return;
      }
    }
    return false;
  };

  const leaveQueue = () => {
    state.pending = false;
    state.queue = undefined;
    state.queueCancel = "hidden";
    state.retry = undefined;
    state.unreachable = false;
    zendesk?.stop();
  };

  return {
    /** Stop waiting for an agent. */
    async cancel() {
      if (state.queueCancel === "busy") {
        return;
      }
      state.queueCancel = "busy";
      changed();
      const done = await request("cancel");
      if (done) {
        leaveQueue();
      } else if (done === false) {
        state.queueCancel = "failed";
      }
      changed();
    },
    async cancelRetry() {
      if (!state.pending) {
        state.retry = undefined;
        changed();
        return;
      }
      if (await request("cancel")) {
        leaveQueue();
      }
      changed();
    },
    clear() {
      operation += 1;
      typing.dispose();
      isTyping = false;
      zendesk?.stop();
    },
    dismissRetry() {
      state.retry = undefined;
      state.unreachable = false;
      changed();
    },
    async retry() {
      if (await request("retry", state.retry)) {
        state.retry = undefined;
        state.queueCancel = "ready";
      }
      changed();
    },
    sendFile: zendesk?.sendFile,
    sendText(text: string) {
      if (state.live && state.platform === zendeskChatPlatform) {
        zendesk?.sendText(text);
      }
    },
    stopTyping,
    /** The visitor changed the text in the message field. */
    typed(text: string) {
      if (!state.live) {
        return;
      }
      if (text.trim() === "") {
        stopTyping();
        return;
      }
      if (!isTyping) {
        tell("start");
      }
      typing.dispose();
      typing = createScope();
      typing.timeout(stopTyping, idle);
    },
    zendesk(name: string, data: Fields) {
      const ended =
        name === "zendesk_cancel_live_chat_request" ||
        name === "zendesk_chatter_ended_chat";
      if (ended) {
        leaveQueue();
        state.live = false;
        state.agents = [];
      }
      zendesk?.event(name, data);
    },
  };
};
export type Handoff = ReturnType<typeof createHandoff>;
