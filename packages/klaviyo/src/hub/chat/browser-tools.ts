import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  parseValue,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { readReply } from "../../replies.js";
import type { Hub } from "../context.js";
import { readShop } from "../page.js";
import { changeCartTool, readCartTool } from "./cart-tools.js";
import type { ToolResult } from "./cart-tools.js";
import { canUsePageTools } from "./page-tools.js";

const doneKey = "atlas_browser_tool_calls_done";
const remembered = 50;
const limit = 15_000;

/** The tools that this page can run for the agent. */
export const listBrowserTools = async (): Promise<Fields[]> => {
  const { isShopify } = readShop();
  const found = await Promise.all(
    (
      [
        ["get_cart", ["get_cart"]],
        ["change_cart", ["get_cart", "update_cart"]],
      ] as const
    ).map(async ([name, needs]) =>
      isShopify || (await canUsePageTools([...needs])) ? [name] : []
    )
  );
  return found
    .flat()
    .map((name) => ({ description: "", input_schema: {}, name }));
};

const tooLate = (name: string): ToolResult => ({
  content: `No reply from ${name} yet. Its result is unknown.`,
  isError: true,
});

const run = async (
  hub: Hub,
  name: string,
  input: Fields
): Promise<ToolResult> => {
  const { promise: isLate, resolve } = Promise.withResolvers<ToolResult>();
  later(hub.signal, limit, () => resolve(tooLate(name)));
  const work = async (): Promise<ToolResult> => {
    try {
      if (name === "get_cart") {
        return await readCartTool(hub);
      }
      if (name === "change_cart") {
        return await changeCartTool(hub, input);
      }
      return { content: `This page has no tool ${name}.`, isError: true };
    } catch (error) {
      return {
        content: error instanceof Error ? error.message : `${name} failed.`,
        isError: true,
      };
    }
  };
  return await Promise.race([work(), isLate]);
};

/** Runs what the agent asks the browser to do, each call once. */
export class BrowserTools {
  private readonly hub: Hub;
  private readonly running = new Set<string>();

  constructor(hub: Hub) {
    this.hub = hub;
  }

  /** Tabs share this list, so that only one of them follows the agent. */
  private remember(id: string) {
    const { session } = this.hub;
    const done = listOf(parseValue(session.read(doneKey))).filter(isText);
    if (done.includes(id)) {
      return false;
    }
    session.write(doneKey, JSON.stringify([...done, id].slice(-remembered)));
    return true;
  }

  private post(path: string, body?: Fields) {
    return this.hub.client.askAsMember(path, {
      body,
      method: "POST",
      service: "chat",
    });
  }

  private answer(ticket: string, id: string, { content, isError }: ToolResult) {
    const send = () =>
      this.post(`tickets/${encodeURIComponent(ticket)}/browser-tool-results`, {
        results: [{ content, is_error: isError, tool_call_id: id }],
      });
    return send().catch(send);
  }

  /** A call names its tool and its arguments the way the service wrote them. */
  async handle(ticket: string, call: Fields) {
    const id = textOf(call.tool_call_id) ?? "";
    const name = textOf(call.tool_name) ?? "";
    const { state = "created" } = call;
    if (!id || !name || state === "claimed" || this.running.has(id)) {
      return;
    }
    this.running.add(id);
    try {
      if (state === "created") {
        const { claimed } = fieldsOf(
          await this.post(
            `tickets/${encodeURIComponent(ticket)}/browser-tool-calls/${encodeURIComponent(id)}/claim`
          )
        );
        if (claimed !== true) {
          return;
        }
        await this.answer(
          ticket,
          id,
          await run(this.hub, name, fieldsOf(call.arguments))
        );
      } else {
        await this.answer(ticket, id, tooLate(name));
      }
    } finally {
      this.running.delete(id);
    }
    await this.next(ticket);
  }

  /** Ask for a call that the socket did not bring. */
  async next(ticket: string) {
    const response = await this.hub.client.openAsVisitor(
      `tickets/${encodeURIComponent(ticket)}/browser-tool-calls/next`,
      { service: "chat" }
    );
    await this.handle(
      ticket,
      fieldsOf(parseFields(await readReply(response))?.call)
    );
  }

  /** The agent leads the visitor to another page, where the chat opens again. */
  act({ arguments: input, name, tool_call_id: id }: Fields) {
    const path = textOf(fieldsOf(input).path) ?? "";
    if (name !== "navigate_to_page" || !path.startsWith("/")) {
      return;
    }
    if (
      !URL.canParse(path, location.origin) ||
      !this.remember(textOf(id) ?? "")
    ) {
      return;
    }
    const target = new URL(path, location.origin);
    if (target.origin === location.origin) {
      target.hash = "#k-hub/chat";
      location.assign(target);
    }
  }
}
