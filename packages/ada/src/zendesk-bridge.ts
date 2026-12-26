import { quietly } from "@ownside/core/async";
import {
  compact,
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { unwrap } from "./fields.js";
import type { ZendeskBridge } from "./handoff.js";
import type { Context } from "./state.js";
import type {
  ZendeskChat,
  ZendeskChatEvent,
  ZendeskFile,
} from "./zendesk-chat.js";

const timing = { connect: 30_000, file: 60_000, step: 10_000 };

const textsIn = (value: Value) =>
  listOf(value)
    .filter((item) => isText(item))
    .filter((item) => item.trim() !== "");
const isAgent = (nick: string | undefined) => nick?.includes("agent") === true;
// oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
const memberOf = (data: Fields) => ({
  type: "agent",
  display_name: textOf(data.display_name),
  agent_id: textOf(data.nick)?.split(":").at(-1),
});

/** Connect a handover to Zendesk Chat through the SDK that the page loaded. */
export const createZendeskBridge = (
  context: Context,
  sdk: ZendeskChat,
  /** Hears that the agent gets the conversation so far. */
  onTranscript: () => void
): ZendeskBridge => {
  const { session, state, thread, wire } = context;
  let scope = createScope();
  let running = false;
  let initialized = false;
  let connected = false;
  let transfer: string | undefined;
  context.scope.add(() => {
    running = false;
    scope.dispose();
  });

  const report = (
    type: string,
    details: Fields = {},
    path = "webhooks/live/"
  ) =>
    wire.call(path, {
      json: compact({
        type,
        ...details,
        by: session.current?.token,
        chat_session: thread.id,
        transfer_id: transfer,
      }),
      method: "POST",
    });

  /** The SDK answers most calls through a callback, and sometimes not at all. */
  const step = (
    run: (done: (error?: Error | null) => void) => void,
    limit = timing.step
  ) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    if (!context.scope.active) {
      return Promise.resolve(false);
    }
    const stop = scope.timeout(() => resolve(false), limit);
    try {
      run((problem) => {
        stop();
        resolve(!problem);
      });
    } catch {
      stop();
      resolve(false);
    }
    return promise;
  };

  const chat = (data: Fields) => {
    const type = textOf(data.type);
    if (type === "chat.queue_position") {
      const position = numberOf(data.queue_position) ?? 0;
      report("live_chat_queue_position", { position });
      return;
    }
    if (!isAgent(textOf(data.nick))) {
      return;
    }
    const member = memberOf(data);
    const timestamp = numberOf(data.timestamp) ?? Date.now();
    switch (type) {
      case "chat.memberjoin": {
        report("live_chat_presence", { member, timestamp });
        break;
      }
      case "chat.memberleave": {
        report("live_chat_presence_left", { member, timestamp });
        break;
      }
      case "chat.msg": {
        const message = { msg: textOf(data.msg) ?? "", timestamp };
        report("live_chat_message", { member, message });
        break;
      }
      case "chat.file": {
        const file = fieldsOf(data.attachment);
        const message = compact({
          mimeType: file.mime_type,
          name: file.name,
          timestamp,
          url: file.url,
        });
        report("live_chat_file_message", { member, message });
        break;
      }
      case "typing": {
        const kind = data.typing === true ? "start" : "end";
        report(`live_chat_typing_${kind}`, { member });
        break;
      }
      default: {
        break;
      }
    }
  };
  const listen = (event: ZendeskChatEvent, handler: (data: Value) => void) => {
    // SAFETY: the SDK passes plain records and texts, which the handlers check.
    const listener = handler as (data: never) => void;
    sdk.on(event, listener);
    scope.add(() => sdk.un(event, listener));
  };

  const token = async (done: (token: string) => void) => {
    const answer = await wire.call("message/live_chat/jwt_token/", {
      json: { chatter_token: session.current?.token ?? "" },
      method: "POST",
    });
    if (context.scope.active) {
      done(textOf(fieldsOf(answer.body).token) ?? "");
    }
  };
  const connect = async (data: Fields) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    scope.timeout(() => resolve(false), timing.connect);
    listen("connection_update", (status) => {
      if (status === "connected") {
        state.link = undefined;
        report(connected ? "live_chat_reconnected" : "live_chat_connected");
        connected = true;
        resolve(true);
      } else if (status === "connecting") {
        state.link = connected ? "reconnecting" : undefined;
        report("live_chat_connecting");
      } else if (status === "closed") {
        state.link = "failed";
        report("live_chat_connection_failure");
        resolve(false);
      }
      context.changed();
    });
    listen("chat", (value) => chat(fieldsOf(value)));
    listen("error", (value) => {
      const errorMessage = textOf(fieldsOf(value).message) ?? String(value);
      report("live_chat_disconnected", { errorMessage });
    });
    listen("agent_update", (value) => {
      const agent = fieldsOf(value);
      if (isAgent(textOf(agent.nick))) {
        const member = compact({
          ...memberOf(agent),
          image_url: textOf(agent.avatar_path),
        });
        report("live_agent_info", { member }, "webhooks/live/agent/");
      }
    });
    if (initialized) {
      return true;
    }
    initialized = true;
    const proxy = textOf(data.override_proxy);
    const setup: Parameters<ZendeskChat["init"]>[0] = {
      account_key: textOf(data.account_key) ?? "",
    };
    if (proxy) {
      setup.override_proxy = proxy;
    }
    if (data.use_zd_auth === true) {
      setup.authentication = { jwt_fn: (done) => token(done) };
    }
    sdk.init(setup);
    return await promise;
  };

  const failed = () => {
    state.unreachable = true;
    state.link = "lost";
    context.changed();
    report("live_chat_init_failure");
  };

  const start = async (data: Fields) => {
    scope.dispose();
    scope = createScope();
    const active = scope;
    running = true;
    transfer = textOf(data.transfer_id);
    state.platform = "zendesk_liveagent";
    state.pending = true;
    state.unreachable = false;
    state.link = undefined;
    context.changed();
    report("live_chat_queue_position", { position: 0 });
    const isConnected = await connect(data);
    if (!active.active) {
      return;
    }
    if (!isConnected) {
      failed();
      return;
    }
    const department = numberOf(data.department_id);
    if (department !== undefined) {
      await step((done) => sdk.setVisitorDefaultDepartment(department, done));
      if (!active.active) {
        return;
      }
      if (sdk.getDepartment?.(department)?.status === "offline") {
        report("live_chat_department_offline");
        return;
      }
    } else if (sdk.getAccountStatus?.() === "offline") {
      report("live_chat_account_offline");
      return;
    }
    const visitor = fieldsOf(data.visitor_info);
    if (Object.keys(visitor).length > 0 && data.use_zd_auth !== true) {
      await step((done) => sdk.setVisitorInfo(visitor, done));
    }
    const tags = textsIn(data.tags);
    if (tags.length > 0) {
      await step((done) => sdk.removeTags(tags, done));
      await step((done) => sdk.addTags(tags, done));
    }
    report("live_chat_init_success");
    const answer = await report("live_chat_send_transcript");
    const { batched_transcript: lines, external_chat_id: id } = unwrap(
      answer.body
    );
    const texts = textsIn(lines);
    if (id !== thread.id || texts.length === 0 || scope !== active) {
      return;
    }
    onTranscript();
    for (const text of texts) {
      if (scope !== active || !running) {
        return;
      }
      // oxlint-disable-next-line no-await-in-loop -- The agent has to see the lines in order.
      await step((done) => sdk.sendChatMsg(text, done));
    }
  };
  const stop = () => {
    if (running) {
      running = false;
      scope.dispose();
      try {
        sdk.endChat({ clear_dept_id_on_chat_ended: true });
      } catch {
        // The SDK already ended the chat.
      }
    }
  };

  return {
    event(name, data) {
      if (name === "zendesk_live_agent_init_conversation") {
        quietly(start(data), failed);
      } else if (
        name === "zendesk_cancel_live_chat_request" ||
        name === "zendesk_chatter_ended_chat"
      ) {
        stop();
      } else if (name === "zendesk_chatter_typing_indicator" && running) {
        sdk.sendTyping(data.is_typing === true);
      }
    },
    async sendFile(file) {
      let sent: ZendeskFile | undefined;
      const isSent = await step(
        (done) =>
          sdk.sendFile(file, (error, data) => {
            sent = {
              mimeType: textOf(data?.mime_type) ?? file.type,
              name: textOf(data?.name) ?? file.name,
              url: textOf(data?.url) ?? "",
            };
            done(error);
          }),
        timing.file
      );
      return isSent ? sent : undefined;
    },
    sendText: (text) => {
      if (running) {
        step((done) => sdk.sendChatMsg(text, done));
      }
    },
    stop,
    typing(active) {
      if (running) {
        sdk.sendTyping(active);
      }
    },
  };
};
