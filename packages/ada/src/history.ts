import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { fieldsIn, read, textIn, unwrap } from "./fields.js";
import { readCapture, readList } from "./incoming.js";
import type { Incoming } from "./incoming.js";
import { readAgent, readAnswered, readMessages } from "./parse.js";
import type { Context } from "./state.js";

const pageLimit = 20;
const pageSize = 25;

interface Past {
  cursor?: string | undefined;
  ids: string[];
  index: number;
}

/** Bring back an earlier conversation, and catch up after a lost connection. */
export const createHistory = (context: Context, incoming: Incoming) => {
  const { session, state, transcript, wire } = context;
  let busy: Promise<void> | undefined;

  /** Conversations from the newest to the oldest, and how far they are read. */
  const past: Past = { ids: [], index: 0 };

  const addLogs = async (id = state.conversation, after?: string) => {
    const token = session.current?.token ?? "";
    const query = new Map([
      ["conversation_id", id ?? ""],
      ["page_size", String(pageSize)],
    ]);
    if (after) {
      query.set("after", after);
    }
    const answer = await wire.call(`logs/${encodeURIComponent(token)}/`, {
      query: Object.fromEntries(query),
    });
    if (!answer.ok || token !== session.current?.token) {
      return;
    }
    const page = unwrap(answer.body);
    for (const key of readAnswered(page, [])) {
      state.answers.set(key, state.answers.get(key) ?? []);
    }
    for (const message of readMessages(page)) {
      if (message.content.type !== "presence") {
        transcript.merge({
          ...message,
          conversation: message.conversation ?? id,
        });
      }
    }
    const entries = listOf(page.log);
    const oldest = entries
      .flatMap((entry) => textOf(fieldsOf(entry)._id) ?? [])
      .toSorted()
      .at(0);
    const hasMore =
      entries.length >= pageSize &&
      oldest !== undefined &&
      (after === undefined || oldest < after);
    return { cursor: hasMore ? oldest : undefined };
  };

  const applyState = (conversation: Fields) => {
    const current = fieldsIn(conversation, "currentState") ?? {};
    const type = textIn(current, "Type") ?? textOf(current._type) ?? "";
    const data = fieldsIn(fieldsIn(current, "data"), "chatData") ?? {};
    state.platform = textIn(conversation, "adaGlassEnv");
    state.ended = conversation.active === false;
    if (type === "live_chat") {
      state.live = true;
      state.agents = listOf(conversation.agents).flatMap(
        (agent) => readAgent(agent) ?? []
      );
    } else if (type === "live_chat_pending") {
      const amount = numberOf(read(current, "queuePosition")) ?? 0;
      const unit = current.queue_unit === "time" ? "time" : "people";
      state.pending = true;
      state.queue = { amount, unit };
      state.queueCancel = "ready";
    } else if (type.includes("list") || type === "capture_guess") {
      state.list = readList(data);
    } else {
      state.capture = readCapture(data);
    }
  };

  const synchronize = async () => {
    await addLogs();
    const seen = new Set<string>();
    let cursor = transcript.resumeCursor;
    while (cursor && !seen.has(cursor) && seen.size < pageLimit) {
      seen.add(cursor);
      // oxlint-disable-next-line no-await-in-loop -- Each page names the next one.
      const answer = await wire.call("messaging/messages", {
        query: { after_cursor: cursor },
      });
      const page = unwrap(answer.body);
      if (!answer.ok) {
        break;
      }
      incoming.enter(textOf(page.conversation_id));
      for (const message of readMessages({
        messages: listOf(page.messages),
      })) {
        incoming.receive(message);
      }
      cursor =
        page.has_more === true ? textOf(page.page_max_cursor) : undefined;
    }
    context.changed();
  };

  return {
    /** Look up the last conversation of the session. */
    async find() {
      const token = encodeURIComponent(session.current?.token ?? "");
      const [visitor, recent] = await Promise.all([
        wire.call(`chatters/chat/${token}/`),
        wire.call(`conversations/recent/chat/${token}/`),
      ]);
      const conversations = listOf(unwrap(recent.body).conversations);
      const conversation = fieldsOf(conversations[0]);
      const id = textOf(conversation._id) ?? textOf(conversation.id);
      if (id) {
        state.conversation = id;
        applyState(conversation);
        past.ids = conversations.flatMap(
          (item) =>
            textOf(fieldsOf(item)._id) ?? textOf(fieldsOf(item).id) ?? []
        );
        const page = await addLogs();
        past.index = page?.cursor ? 0 : 1;
        past.cursor = page?.cursor;
        state.older = past.index < past.ids.length;
        state.engaged = transcript.all.some(
          (message) => message.sender === "user"
        );
      }
      return { found: id !== undefined, visitor: unwrap(visitor.body) };
    },
    /** Read the messages before the ones that are shown. */
    async older() {
      const id = past.ids[past.index];
      if (!id || !state.older || state.loadingOlder) {
        return;
      }
      state.loadingOlder = true;
      context.changed();
      const page = await addLogs(id, past.cursor);
      state.loadingOlder = false;
      if (page) {
        past.index += page.cursor ? 0 : 1;
        past.cursor = page.cursor;
        state.older = past.index < past.ids.length;
      }
      context.changed();
    },
    /** Ask for everything since the last message. Does nothing in an empty chat. */
    sync() {
      if (!state.conversation || transcript.resumeCursor === undefined) {
        return Promise.resolve();
      }
      const run = async () => {
        await synchronize();
        busy = undefined;
      };
      busy ??= run();
      return busy;
    },
  };
};
export type History = ReturnType<typeof createHistory>;
