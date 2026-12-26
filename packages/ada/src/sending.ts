import { compact, fieldsOf, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { announceLast } from "./announcements.js";
import { publicMessage } from "./messages.js";
import type { Content, Message, QuickReply } from "./messages.js";
import type { MetaFields } from "./options.js";
import { limitOf } from "./state.js";
import type { Context, LabelKey } from "./state.js";
import { temporaryId } from "./transcript.js";
import type { Answer, Call } from "./wire.js";

export interface Draft {
  /** Left out for files that go to an agent. */
  body?: string | undefined;
  buttonType?: "suggestion" | "switch" | undefined;
  content?: Content | undefined;
  data?: Value | undefined;
  /** Further members of the request, such as the address of a file. */
  extra?: Fields | undefined;
  path?: string | undefined;
  programmatic?: boolean | undefined;
  /** Members that go before the data, for files that go to an agent. */
  route?: Fields | undefined;
  /** The page does not hear about files for the bot. */
  silent?: boolean | undefined;
  quickReply?: boolean | undefined;
  /** The text in the chat when it differs from the text that is sent. */
  shown?: string | undefined;
  timeout?: number | undefined;
  type: string;
  /** Goes out right after another message. */
  unpaced?: boolean | undefined;
  /** Appears once the service sends it back. */
  unshown?: boolean | undefined;
  /** The service decides whether it accepts the answer to a question. */
  validated?: boolean | undefined;
}
export interface Result {
  accepted: boolean;
  code?: string | undefined;
  id: string;
  /** Why the service refused the message. */
  reason?: string | undefined;
  status?: number | undefined;
  temporary?: string | undefined;
}
interface Pending {
  draft: Draft;
  id: string;
  sent: boolean;
  temporary: string;
}

const echoWait = 15_000;
const spacing = 200;
const failures = new Map<number, LabelKey>([
  [0, "NETWORK_ERROR"],
  [413, "MESSAGE_TOO_LARGE"],
  [429, "MESSAGE_RATE_LIMITED"],
]);
/** Stands for a message of a conversation that is over. */
const stale: Answer = { body: null, notSent: true, ok: false, status: 0 };
const refused = "Returning Capture Validation Error";

export interface SendingHooks {
  /** The visitor wrote something for the first time. */
  engaged: () => void;
  /** Pass a text on to an agent who works in another service. */
  relay: (text: string) => void;
  /** Tell an agent that the visitor stopped typing. */
  settleTyping: () => void;
  slow: () => void;
  /** Stop what the agent says in a call. */
  interrupt: () => void;
  /** Resolves when the agent of a call is ready for a text. Undefined at any other time. */
  turn: () => Promise<null> | undefined;
}

const reasonOf = ({ body }: Answer) => {
  const source = fieldsOf(body);
  return (
    textOf(source.failure_reason) ??
    textOf(source.error) ??
    textOf(source.message)
  );
};

export const createSending = (context: Context, hooks: SendingHooks) => {
  const { labels, publish, session, state, thread, transcript, wire } = context;
  const pending = new Map<string, Pending>();
  const waiting = new Map<string, () => void>();
  let last = 0;

  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  const address = (temporary: string) => ({
    temp_message_uuid: temporary,
    external_chat_id: thread.id,
  });
  const messageOf = ({ draft, id, temporary }: Pending): Message => ({
    body: draft.shown ?? draft.body ?? "",
    content: draft.content ?? { buttonType: draft.buttonType, type: "text" },
    cursor: temporary,
    id,
    key: id,
    origin: draft.programmatic ? "programmatic" : undefined,
    reviewable: false,
    sender: "user",
    temporaryId: temporary,
    time: Date.now(),
  });
  const show = (entry: Pending, status?: Message["status"]) => {
    const { id, temporary } = entry;
    if (transcript.all.some((item) => item.temporaryId === temporary)) {
      transcript.update(id, { status });
      return;
    }
    transcript.merge({ ...messageOf(entry), status });
    announceLast(context);
  };
  /** The answer and the copy on the socket can come in any order. */
  const settle = (entry: Pending, copy?: Message) => {
    if (entry.sent) {
      return;
    }
    entry.sent = true;
    if (!copy && !entry.draft.unshown) {
      show(entry);
    }
    state.engaged = true;
    hooks.engaged();
    if (
      entry.draft.type === "secret" ||
      entry.draft.silent ||
      context.options.enableProgrammaticControl !== true
    ) {
      return;
    }
    const known = transcript.all.find(
      (item) => item.temporaryId === entry.temporary
    );
    const { draft } = entry;
    publish("ada:message:sent", {
      message: publicMessage({
        ...(copy ?? known ?? messageOf(entry)),
        body: draft.body ?? "",
        content: draft.content ??
          known?.content ?? { buttonType: draft.buttonType, type: "text" },
        origin: draft.programmatic ? "programmatic" : undefined,
      }),
    });
  };
  const fail = (entry: Pending, answer: Answer) => {
    if (entry.draft.unshown) {
      return;
    }
    state.error = {
      key: failures.get(answer.status) ?? "MESSAGE_SEND_FAILED",
    };
    if (!entry.draft.validated) {
      show(entry, "failed");
    }
  };

  /** The agent of a call answers one thing at a time. */
  const deliver = async (
    path: string,
    call: Call,
    isCurrent: () => boolean
  ) => {
    const turn = hooks.turn();
    if (turn) {
      await turn;
    }
    if (!isCurrent()) {
      return stale;
    }
    const answer = await wire.call(path, call);
    const { code } = fieldsOf(fieldsOf(answer.body).error);
    const next = hooks.turn();
    if (answer.status !== 409 || code !== "turn_busy" || !next) {
      return answer;
    }
    await next;
    return isCurrent() ? wire.call(path, call) : answer;
  };
  const post = async (entry: Pending): Promise<Result> => {
    const { draft, id, temporary } = entry;
    const by = session.current?.token ?? "";
    const conversation = thread.id;
    pending.set(temporary, entry);
    const call: Call = {
      json: compact({
        body: draft.body,
        by,
        type: draft.type,
        ...address(temporary),
        ...draft.route,
        data: draft.data ?? null,
        ...draft.extra,
        button_type: draft.buttonType,
        quick_reply: draft.quickReply,
      }),
      method: "POST",
      timeout: draft.timeout,
    };
    const answer = await deliver(
      draft.path ?? "message/chat/",
      call,
      () => thread.id === conversation
    );
    // A new conversation leaves the old message behind.
    if (thread.id !== conversation) {
      return { accepted: true, id };
    }
    const { status } = answer;
    if (textOf(fieldsOf(answer.body).message) === refused) {
      state.captureInvalid = true;
      context.changed();
      return { accepted: false, code: "INVALID", id, status };
    }
    if (answer.ok) {
      settle(entry);
      hooks.slow();
    } else if (!entry.sent) {
      fail(entry, answer);
    }
    context.changed();
    return entry.sent
      ? { accepted: true, id, temporary }
      : {
          accepted: false,
          code: "DISPATCH_FAILED",
          id,
          reason: reasonOf(answer),
          status,
          temporary,
        };
  };

  /** Explain why nothing can be sent now. */
  const obstacle = (unpaced = false) => {
    if (!session.current || state.outage === "down") {
      return "NOT_READY";
    }
    if (!unpaced && Date.now() - last < spacing) {
      state.error = { key: "MESSAGE_RATE_LIMITED" };
      context.changed();
      return "RATE_LIMITED";
    }
  };

  const send = async (draft: Draft): Promise<Result> => {
    const code = obstacle(draft.unpaced);
    const id = crypto.randomUUID();
    if (code) {
      return { accepted: false, code, id };
    }
    hooks.interrupt();
    last = Date.now();
    state.error = undefined;
    state.captureInvalid = false;
    if (state.live) {
      hooks.settleTyping();
    }
    if (draft.type === "text" && draft.body) {
      hooks.relay(draft.body);
    }
    const entry: Pending = { draft, id, sent: false, temporary: temporaryId() };
    if (!draft.validated && !draft.unshown) {
      show(entry, "sending");
    }
    context.changed();
    return await post(entry);
  };

  const sendText = (text: string, programmatic = false) => {
    if (text.length > limitOf(state)) {
      state.error = { key: "MESSAGE_TOO_LARGE" };
      context.changed();
      const result: Result = { accepted: false, code: "TOO_LONG", id: "" };
      return Promise.resolve(result);
    }
    const { capture } = state;
    return send({
      body: text,
      data: capture && { "validate-capture": true },
      programmatic,
      type: state.secret ? "secret" : "text",
      validated: capture !== undefined,
    });
  };

  const answerReply = async (
    message: Message,
    reply: QuickReply,
    programmatic = false
  ) => {
    const plain = reply.buttonType === "accepted_value";
    const text = reply.label || (reply.value ?? "");
    state.answers.set(message.key, [text]);
    const result = await send(
      plain
        ? { body: text, programmatic, quickReply: true, type: "text" }
        : {
            body: text,
            buttonType: reply.buttonType === "switch" ? "switch" : "suggestion",
            data: reply.target,
            programmatic,
            type: "trigger",
          }
    );
    const { status = 0 } = result;
    // Only a clear refusal makes the buttons available again.
    if (!result.accepted && (status === 0 ? !!result.code : status < 500)) {
      state.answers.delete(message.key);
      context.changed();
    }
    return result;
  };

  /** Leave a question without an answer. */
  const trigger = async (label: string, target: string) => {
    const { capture, list } = state;
    const result = await send({
      body: label,
      buttonType: "suggestion",
      data: target,
      type: "trigger",
    });
    if (result.accepted) {
      state.capture = state.capture === capture ? undefined : state.capture;
      state.list = state.list === list ? undefined : state.list;
      state.captureInvalid = false;
      context.changed();
    }
    return result;
  };

  return {
    answerReply,
    /** Wait until the service sends a message back. */
    async arrived(temporary: string) {
      const isKnown = transcript.all.some(
        (item) => item.temporaryId === temporary && !item.status
      );
      if (isKnown) {
        return true;
      }
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const stop = context.scope.timeout(() => resolve(false), echoWait);
      waiting.set(temporary, () => resolve(true));
      const isBack = await promise;
      stop();
      waiting.delete(temporary);
      return isBack;
    },
    async chooseOption(message: Message, id: string, label: string) {
      state.answers.set(message.key, [id]);
      const result = await send({
        body: id,
        buttonType: "suggestion",
        content: { type: "text" },
        shown: label,
        type: "selected_option",
      });
      if (!result.accepted) {
        state.answers.delete(message.key);
        context.changed();
      }
    },
    async chooseSeveral(message: Message, labels_: readonly string[]) {
      state.answers.set(message.key, labels_);
      const result = await send({
        body: labels_.join("; "),
        quickReply: true,
        type: "text",
      });
      if (!result.accepted) {
        state.answers.delete(message.key);
        context.changed();
      }
    },
    clear() {
      pending.clear();
      last = 0;
    },
    echoed(message: Message) {
      waiting.get(message.temporaryId ?? "")?.();
      const entry = pending.get(message.temporaryId ?? "");
      if (entry) {
        settle(entry, message);
        pending.delete(entry.temporary);
      }
    },
    /** Ask the bot to open the conversation. */
    async greet(answer: {
      explicit?: boolean | undefined;
      handle?: string | undefined;
      id?: string | undefined;
    }) {
      const { account, options } = context;
      const greeting = answer.handle ?? account.greeting ?? options.handle;
      await wire.call("message/chat/", {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        json: compact({
          by: session.current?.token ?? "",
          type: "greeting",
          temp_message_uuid: temporaryId(),
          external_chat_id: thread.id,
          body: "",
          data: null,
          language: labels.language,
          handle: answer.id ? undefined : greeting,
          response_id: answer.id,
          explicitly_requested: answer.explicit ? true : undefined,
        }),
        method: "POST",
      });
    },
    async playbook(id: string, plain: MetaFields, sensitive: MetaFields) {
      const by = session.current?.token;
      if (!by) {
        throw new Error("triggerPlaybook requires an active session");
      }
      const answer = await wire.call("message/chat/", {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        json: {
          by,
          type: "trigger_playbook",
          playbook_id: id,
          meta_fields: plain,
          sensitive_meta_fields: sensitive,
          temp_message_uuid: temporaryId(),
          external_chat_id: thread.id,
          data: null,
        },
        method: "POST",
      });
      const body = fieldsOf(answer.body);
      if (answer.ok) {
        if (body.accepted !== true) {
          throw new Error("triggerPlaybook was not accepted");
        }
        return;
      }
      const reasons = new Map([
        [401, "unauthorized"],
        [403, "unauthorized"],
        [429, "rate_limited"],
      ]);
      const known = isText(body.failure_reason) ? body.failure_reason : "";
      if (answer.status >= 400 && answer.status < 500) {
        const reason = known || (reasons.get(answer.status) ?? "refused");
        throw new Error(`triggerPlaybook rejected: ${reason}`);
      }
      throw new Error(known || "trigger_unavailable");
    },
    retry(message: Message) {
      const entry = pending.get(message.temporaryId ?? "");
      if (entry && !obstacle()) {
        last = Date.now();
        state.error = undefined;
        transcript.update(message.id, { status: "sending" });
        context.changed();
        post(entry);
      }
    },
    send,
    sendText,
    async submitList(texts: readonly string[], positions: readonly number[]) {
      const selected = state.list?.indexed ? positions.map(String) : [...texts];
      const result = await send({
        body: texts.join("; "),
        data: { selected, selected_text: [...texts] },
        type: "list_selection",
      });
      if (result.accepted) {
        state.list = undefined;
        context.changed();
      }
    },
    trigger,
  };
};
export type Sending = ReturnType<typeof createSending>;
