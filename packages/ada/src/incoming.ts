import {
  copyValue,
  fieldsOf,
  isFlag,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { announceLast } from "./announcements.js";
import { fieldsIn, flagIn, read, textIn, unwrap } from "./fields.js";
import { publicMessage } from "./messages.js";
import type { ContentOf, Message } from "./messages.js";
import { readAnswered, readMessages } from "./parse.js";
import { publishConversation } from "./state.js";
import type { Capture, Context, ListQuestion } from "./state.js";
import { temporaryId } from "./transcript.js";

export interface IncomingHooks {
  customEvent: (data: Fields) => void;
  /** A visitor message came back. Tells it apart from the answer to its request. */
  echoed: (message: Message) => void;
  expired: () => void;
  fileRequested: (data: Fields) => void;
  language: (language: string) => void;
  /** The service asks for a rating of the agent. */
  invited: (message: Message) => void;
  loadSurvey: (target: "agent" | "bot") => void;
  /** News for the visitor, such as an answer or an agent who joins. */
  notify: (message: Message) => void;
  replied: () => void;
  resync: () => void;
  voiceEnded: (data: Fields) => void;
  zendesk: (event: string, data: Fields) => void;
}

const captures = new Set(["capture", "variable_auto_capture"]);
const lists = new Set(["list_selection", "capture_guess"]);
const lobData = (data: Fields) => {
  const value = read(fieldsIn(data, "lobListData"), "data");
  return Object.keys(fieldsOf(value)).length > 0;
};

export const readCapture = (data: Fields): Capture | undefined => {
  const input = fieldsIn(data, "messageInput");
  return (
    input && {
      cancelId: textIn(input, "cancelCaptureResponseId"),
      cancelLabel: textIn(input, "cancelCaptureLabel"),
      dataId: textIn(data, "dataId") ?? "",
      error: textIn(input, "validationErrorMessage"),
      optional: flagIn(input, "isOptional") ?? false,
      placeholder: textIn(input, "placeholder"),
      validation: textIn(input, "validation"),
    }
  );
};
export const readList = (data: Fields): ListQuestion | undefined => {
  const source = fieldsIn(data, "listSelection");
  if (!source) {
    return;
  }
  const exit = flagIn(source, "showExitListOptionBlock") ?? false;
  return {
    cancelId: textIn(source, "cancelCaptureResponseId"),
    exitLabel: exit ? (textIn(source, "cancelCaptureLabel") ?? "") : undefined,
    indexed: lobData(data),
    optional: flagIn(source, "isOptional") ?? false,
  };
};

const remembered = 64;
const streamLimit = 10_000;

/** Turn the events of the service into state and into events for the page. */
export const createIncoming = (context: Context, hooks: IncomingHooks) => {
  const { publish, scope, state, transcript } = context;
  const handled: string[] = [];
  let generation = -1;

  const leave = () => {
    if (state.agents.length > 0 || state.live) {
      publishConversation(context, "ada:agent:left");
    }
    state.agents = [];
    state.typing.clear();
    state.live = false;
  };
  const stopWaiting = () => {
    state.pending = false;
    state.queue = undefined;
    state.queueCancel = "hidden";
  };

  const presence = (message: Message) => {
    const { event }: ContentOf<"presence"> =
      message.content.type === "presence"
        ? message.content
        : { event: "generic", type: "presence" };
    const { agent } = message;
    switch (event) {
      case "agent_arrival": {
        const isKnown =
          state.live && state.agents.some(({ id }) => id === agent?.id);
        if (agent) {
          state.agents = [
            ...state.agents.filter(({ id }) => id !== agent.id),
            agent,
          ];
        }
        stopWaiting();
        state.live = true;
        state.retry = undefined;
        hooks.loadSurvey("agent");
        if (!isKnown) {
          publishConversation(context, "ada:agent:joined");
        }
        hooks.notify(message);
        break;
      }
      case "agent_depart":
      case "agent_snoozed": {
        if (agent) {
          const before = state.agents.length;
          state.agents = state.agents.filter(({ id }) => id !== agent.id);
          state.typing.delete(agent.id);
          if (before > 0 && state.agents.length === 0) {
            publishConversation(context, "ada:agent:left");
            state.live = false;
          }
        }
        hooks.notify(message);
        break;
      }
      case "conversation_ended":
      case "conversation_timeout":
      case "live_chat_end": {
        leave();
        stopWaiting();
        state.ended ||= event !== "live_chat_end";
        break;
      }
      case "generic": {
        if (agent) {
          state.agents = [
            agent,
            ...state.agents.filter(({ id }) => id !== agent.id),
          ];
        }
        break;
      }
      case "unified_reasoner_generation_finished":
      case "unified_reasoner_generation_started": {
        state.generating = event.endsWith("started");
        return;
      }
      default: {
        break;
      }
    }
    transcript.merge(message);
    announceLast(context);
  };

  const isControlled = context.options.enableProgrammaticControl === true;
  const announce = (message: Message) => {
    publishConversation(context, "ada:conversation:message", {
      author: message.sender,
      message_id: message.id,
    });
    // The texts of a conversation only reach a page that asked for control.
    if (isControlled) {
      publish("ada:message:received", { message: publicMessage(message) });
    }
  };

  const receive = (message: Message) => {
    if (
      message.conversation !== undefined &&
      message.conversation === context.thread.left
    ) {
      return;
    }
    if (message.content.type === "presence") {
      presence(message);
      return;
    }
    if (message.sender === "user") {
      hooks.echoed(message);
    }
    if (message.content.type === "text" && !message.body) {
      return;
    }
    const isNews = transcript.merge(message);
    if (message.status === "partial") {
      return;
    }
    announceLast(context);
    if (!isNews) {
      return;
    }
    if (message.sender !== "user") {
      hooks.replied();
      announce(message);
      hooks.notify(message);
      if (
        message.content.type === "csat" &&
        message.content.score === undefined
      ) {
        hooks.invited(message);
      }
    }
  };

  const enter = (conversation: string | undefined) => {
    if (!conversation || conversation === state.conversation) {
      return;
    }
    if (state.conversation) {
      publish("ada:conversation:change", { id: conversation });
    }
    state.conversation = conversation;
  };

  const wait = (amount: number, unit: "people" | "time") => {
    state.queue = { amount, unit };
    state.queueCancel =
      state.queueCancel === "hidden" ? "ready" : state.queueCancel;
  };
  const follow = (data: Fields) => {
    const active = data.in_state;
    const revision = numberOf(data.state_generation);
    if (!isFlag(active) || (revision !== undefined && revision < generation)) {
      return;
    }
    generation = revision ?? generation;
    const type = textOf(data.state_type) ?? "";
    const details = fieldsOf(data.state_data);
    if (captures.has(type)) {
      state.capture = active ? readCapture(details) : undefined;
      state.captureInvalid = false;
      state.list = undefined;
    } else if (lists.has(type)) {
      state.list = active ? readList(details) : undefined;
      state.capture = undefined;
    } else if (type === "live_chat") {
      if (active) {
        stopWaiting();
        state.live = true;
      } else {
        leave();
      }
    } else if (type === "live_chat_pending") {
      if (active) {
        state.pending = true;
      } else {
        stopWaiting();
      }
    }
    const amount = numberOf(data.queue_position);
    if (amount !== undefined && data.queue_unit !== "time") {
      wait(amount, "people");
    }
  };

  const notified = (data: Fields) => {
    const info = fieldsOf(data.notification_info);
    if (info.type !== "live_agent_queue") {
      return;
    }
    const amount = numberOf(info.amount);
    if (info.unit === "unknown") {
      wait(0, "people");
    } else if (amount !== undefined) {
      wait(amount, info.unit === "time" ? "time" : "people");
    }
  };

  const typing = (data: Fields) => {
    const active = data.is_typing;
    const agent = textIn(data, "agentInternalId") ?? state.agents.at(-1)?.id;
    if (!isFlag(active) || !agent || active === state.typing.has(agent)) {
      return;
    }
    if (active) {
      state.typing.add(agent);
    } else {
      state.typing.delete(agent);
    }
    publish(`ada:typing:${active ? "start" : "stop"}`, { agentId: agent });
  };

  const signedIn = (data: Fields) => {
    const id = textOf(data._id);
    const message = transcript.all.find((item) => item.id === id);
    if (message?.content.type === "sign_in") {
      const expired = fieldsOf(data.message).auth_link_expired === true;
      transcript.update(message.id, {
        content: { ...message.content, expired },
      });
    }
  };

  const offerRetry = (data: Fields) => {
    state.retry = textOf(data.transfer_id) ?? "";
    state.pending = true;
    state.queue = undefined;
    state.queueCancel = "hidden";
  };

  const handlers = new Map<string, (data: Fields) => void>([
    ["agent_file_transfer", (data) => hooks.fileRequested(data)],
    [
      "ada_glass_env_update",
      (data) => {
        state.platform = textOf(data.ada_glass_env);
      },
    ],
    ["conversation_expired", () => hooks.expired()],
    ["conversation_state_changed", follow],
    ["custom-javascript-event", (data) => hooks.customEvent(data)],
    [
      "interaction_closed",
      () => {
        state.ended = true;
      },
    ],
    [
      "language",
      (data) => {
        const language = textOf(data.language);
        if (language) {
          hooks.language(language);
        }
      },
    ],
    ["live_agent_typing_indicator", typing],
    [
      "message-added",
      (data) => {
        const conversation = textOf(data.conversation_id);
        if (
          conversation === undefined ||
          conversation !== context.thread.left
        ) {
          enter(conversation);
        }
        for (const key of readAnswered(data, transcript.all)) {
          state.answers.set(key, state.answers.get(key) ?? []);
        }
        for (const message of readMessages(data)) {
          if (message.conversation !== context.thread.left) {
            enter(message.conversation);
          }
          receive(message);
        }
      },
    ],
    [
      "message_state",
      (data) => {
        if (data.state === "fail") {
          state.error = { key: "SOMETHING_WENT_WRONG" };
        }
      },
    ],
    ["notification", notified],
    ["oauth-success", signedIn],
    ["request_retry_handoff", offerRetry],
    [
      "request_secret_message",
      () => {
        state.secret = true;
      },
    ],
    [
      "secret_message_received_by_agent",
      () => {
        state.secret = false;
      },
    ],
    [
      "typing_indicator",
      (data) => {
        state.generating = data.is_typing === true;
      },
    ],
    ["voice-session-ended", (data) => hooks.voiceEnded(data)],
  ]);

  return {
    /** Text that arrives while the bot is still writing. */
    delta(data: Fields) {
      const stream = textOf(data.stream_id);
      const text = textOf(data.text);
      if (!stream || text === undefined) {
        return;
      }
      const known = transcript.all.find((message) => message.stream === stream);
      if (known && known.status !== "partial") {
        return;
      }
      if (data.status === "aborted") {
        if (known) {
          transcript.remove(known.id);
        }
      } else {
        enter(textOf(data.conversation_id));
        const at = known?.time ?? Date.now();
        transcript.merge({
          body: text,
          content: { type: "text" },
          cursor: known?.cursor ?? temporaryId(),
          id: known?.id ?? stream,
          key: known?.key ?? stream,
          reviewable: false,
          sender: "bot",
          status: "partial",
          stream,
          time: at,
        });
        if (data.status === "final") {
          scope.timeout(() => {
            const late = transcript.all.find(
              (message) => message.stream === stream
            );
            if (late?.status === "partial") {
              hooks.resync();
            }
          }, streamLimit);
        }
      }
      context.changed();
    },
    enter,
    event(name: string, data: Fields) {
      const id = textOf(data._ada_event_id);
      if (id !== undefined) {
        if (handled.includes(id)) {
          return;
        }
        handled.push(id);
        handled.splice(0, handled.length - remembered);
      }
      if (name.startsWith("zendesk_")) {
        hooks.zendesk(name, data);
      }
      handlers.get(name)?.(data);
      context.changed();
    },
    receive,
    reset() {
      generation = -1;
    },
    stopWaiting,
  };
};
export type Incoming = ReturnType<typeof createIncoming>;

/** Details that the service adds to an event of the account's own script. */
export const customEventData = (data: Fields, answer: Fields): Fields => {
  const source = unwrap(answer, "chatter_data");
  const event = copyValue(fieldsOf(source.event_data));
  const { event_name: name } = fieldsOf(data.event_data);
  return name === undefined ? event : { ...event, event_name: name };
};
