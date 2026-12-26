import { isCallable } from "@ownside/core/callable";
import {
  compact,
  copyValue,
  fieldsOf,
  isFields,
  isFlag,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { formsOf } from "./bot.js";
import type { Context } from "./context.js";
import type { EventName, Events, FrontChatListener } from "./events.js";
import { readIdentity, readInset } from "./options.js";
import type { Argument } from "./options.js";
import { hide, restart, show, shutdown } from "./session.js";

/** What a command hands back: a value, or a function that stops listening. */
export type FrontChatResult =
  | Value
  | FrontChatListener
  | (() => void)
  | undefined;

const subscriptions = new Map<string, EventName>([
  ["onContactFormSubmit", "form"],
  ["onInboundMessageReceived", "inbound"],
  ["onUnreadChange", "unread"],
  ["onWindowVisibilityChanged", "visible"],
]);
const actions = new Set([
  "hide",
  "identity",
  "navigate",
  "restart",
  "setPageInset",
  "show",
  "shutdown",
  "triggerMessage",
]);
/** These act at once, also while the widget still loads. */
const immediate = new Set(["hide", "setPageInset", "show", "shutdown"]);
/** Tools of Front's own settings page and support team. They do nothing here. */
const internal = new Set([
  "debug",
  "debugContextDocument",
  "debugContextScreenshot",
  "debugFetchNewSuggestions",
  "previewChatbot",
  "previewSettings",
]);
const historyRoute = "conversationHistory";
const adminHost = /(?:^|\.)frontapp\.com$/u;

const perform = (context: Context, name: string, given: Value) => {
  const { state } = context;
  const params = fieldsOf(given);
  switch (name) {
    case "hide": {
      hide(context);
      break;
    }
    case "identity": {
      state.identity = { ...state.identity, ...readIdentity(params) };
      state.captured ||= Boolean(state.identity.email);
      if (params.userId && state.identity.userId) {
        state.user = state.identity.userId;
      }
      context.render();
      break;
    }
    case "navigate": {
      if (params.route === historyRoute) {
        state.page = { name: "history" };
        context.render();
      } else {
        console.error(`[Front] Invalid route "${String(params.route)}"`);
      }
      break;
    }
    case "restart": {
      void restart(context);
      break;
    }
    case "setPageInset": {
      state.inset = readInset(given);
      context.render();
      break;
    }
    case "show": {
      show(context);
      break;
    }
    case "shutdown": {
      const { clearSession } = params;
      if (clearSession !== undefined && !isFlag(clearSession)) {
        console.error("[Front] shutdown needs true or false for clearSession.");
      }
      void shutdown(context, clearSession === true);
      break;
    }
    case "triggerMessage": {
      const body = textOf(params.body);
      if (body && adminHost.test(location.hostname)) {
        context.events.emit("inbound");
      }
      break;
    }
    default: {
      break;
    }
  }
};

const describe = (name: string, given: Value): Fields => ({
  meta: compact({
    command_name: name,
    command_params: isFields(given) ? copyValue(given) : given,
  }),
});

const isReady = ({ state }: Context) =>
  state.ready || state.phase === "shutdown";
const act = (context: Context, name: string, given: Value) => {
  context.reports.add("sdk_command_executed", describe(name, given));
  try {
    perform(context, name, given);
  } catch (error) {
    // A wrong command must not stop the code of the page.
    console.error(error);
  }
};

const currentOf = (context: Context | undefined, event: EventName): Value[] => {
  switch (event) {
    case "form": {
      return context
        ? [formsOf(context)]
        : [
            {
              bot_contact_form_responses: [],
              contact_form_responses: { custom_fields: {} },
              decision_tree_responses: [],
            },
          ];
    }
    case "unread": {
      return [
        {
          source: context?.state.phase === "chatbot" ? "chatbot" : "user",
          unread_count: context?.state.unread ?? 0,
        },
      ];
    }
    case "visible": {
      const { open, phase } = context?.state ?? {};
      return [{ is_window_visible: open === true && phase !== "shutdown" }];
    }
    default: {
      return [];
    }
  }
};

interface Place {
  context: () => Context | undefined;
  events: Events;
  init: (options: Argument) => void;
}
/** The commands of the page. They wait until the widget can carry them out. */
export const createCommands = ({ context: current, events, init }: Place) => {
  let waiting: { given: Value; name: string }[] = [];
  const listen = (event: EventName, argument: Argument) => {
    if (!isCallable(argument)) {
      return;
    }
    const stop = events.on(event, argument, ...currentOf(current(), event));
    return event === "unread" ? argument : stop;
  };
  const run = (name: string, argument?: Argument): FrontChatResult => {
    const event = subscriptions.get(name);
    if (event) {
      return listen(event, argument);
    }
    const context = current();
    if (name === "init") {
      init(argument);
    } else if (name === "offUnreadChange") {
      if (isCallable(argument)) {
        events.off("unread", argument);
      }
    } else if (name === "unread_count") {
      return context?.state.unread ?? 0;
    } else if (name === "user_id") {
      return context?.state.user;
    } else if (actions.has(name)) {
      // SAFETY: Actions take plain data. A function has no meaning for them and is dropped.
      const given = isCallable(argument) ? undefined : (argument as Value);
      if (context && (isReady(context) || immediate.has(name))) {
        act(context, name, given);
      } else {
        waiting.push({ given, name });
      }
    } else if (!internal.has(name)) {
      console.error(`[FrontChat] Command not found: "${name}"`);
    }
  };
  return {
    /** Carry out what the page asked for before the widget was ready. */
    drain() {
      const queue = waiting;
      waiting = [];
      for (const { given, name } of queue) {
        const context = current();
        if (context) {
          act(context, name, given);
        }
      }
    },
    run,
  };
};
