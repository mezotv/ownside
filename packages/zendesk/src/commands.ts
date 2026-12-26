import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Hooks } from "./core.js";
import type { Events } from "./events.js";
import { eventTypes, isEventName } from "./events.js";
import type { Messenger } from "./messenger.js";
import { cleanTags, isMetadata } from "./metadata.js";
import { callbackOf, callPage, dataOf, hostApiOf } from "./page-calls.js";
import type { ZendeskArgument, ZendeskCallback } from "./page-calls.js";
import { placesOf, RenderFailedError } from "./placement.js";
import { createRequests } from "./requests.js";
import type { Answer } from "./requests.js";

export type ZendeskResult = (() => void) | undefined;
type Method = (...args: ZendeskArgument[]) => ZendeskResult;
type Methods = ReadonlyMap<string, Method>;

const updateDelay = 500;
const needsFunction = "This command needs a function.";
const levels = new Map([
  ["all", "all"],
  ["functional", "functional"],
  ["none", "none"],
  ["true", "all"],
  ["false", "none"],
] as const);
/** Read the value of the `cookies` setting. */
export const levelOf = (value: ZendeskArgument) => {
  const data = String(dataOf(value));
  return [...levels].find(([name]) => name === data)?.[1];
};
const isLocale = (value: Value): value is string => {
  try {
    return isText(value) && Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
};

/** What the hooks of the page see of a message. */
const describe = (
  message: Parameters<NonNullable<Hooks["beforeDisplay"]>>[0]
): Fields =>
  // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
  ({
    metadata: message.metadata,
    type: message.type,
    receivedAt: new Date(message.received * 1000).toISOString(),
  });
const setSendHook = (hooks: Hooks, change: ZendeskCallback) => {
  hooks.beforeSend = (message, conversationId) => {
    const next = callPage(change, describe(message), { conversationId });
    const { metadata } = fieldsOf(next);
    return isMetadata(metadata) ? { ...message, metadata } : message;
  };
  return () => {
    delete hooks.beforeSend;
  };
};
const setDisplayHook = (hooks: Hooks, change: ZendeskCallback) => {
  hooks.beforeDisplay = (message) => {
    // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
    const next = callPage(change, {
      ...describe(message),
      id: message.id,
      author: { displayName: message.name },
    });
    if (next === null) {
      return null;
    }
    const name = textOf(fieldsOf(fieldsOf(next).author).displayName);
    return name === undefined ? message : { ...message, name };
  };
  return () => {
    delete hooks.beforeDisplay;
  };
};

/** Listeners work without a messenger, because the page may add them early. */
export const createListeners = (
  events: Events,
  unread: () => number,
  note: (message: string) => void
): Methods =>
  new Map<string, Method>([
    [
      "unreadMessages",
      (value) => {
        const callback = callbackOf(value);
        if (!callback) {
          note(needsFunction);
          return;
        }
        const counter = (count: number) => callPage(callback, count);
        events.counters.add(counter);
        counter(unread());
      },
    ],
    ...Object.keys(eventTypes)
      .filter(isEventName)
      .map((name): [string, Method] => [
        name,
        (value) => {
          const callback = callbackOf(value);
          if (!callback) {
            note(needsFunction);
            return;
          }
          return events.listen(name, (event) =>
            callPage(callback, { ...event })
          );
        },
      ]),
  ]);

const createSettings = (messenger: Messenger): Methods => {
  const { core, customization, extensions, metadata, state } = messenger;
  const { note } = core;
  const finish = (value: ZendeskArgument) => {
    const callback = callbackOf(value);
    if (callback) {
      callPage(callback);
    } else if (value !== undefined) {
      note(needsFunction);
    }
  };
  const hook =
    (set: typeof setSendHook): Method =>
    (value) => {
      const callback = callbackOf(value);
      if (callback) {
        return set(core.hooks, callback);
      }
      note(needsFunction);
    };
  const setMetadata = (value: Value, keep: (value: Fields) => void) => {
    if (isMetadata(value)) {
      keep(value);
    } else {
      note("Metadata needs plain values and at most 4 KB.");
    }
  };
  return new Map<string, Method>([
    [
      "behavior",
      (value) => {
        customization.setBehavior(dataOf(value));
        core.changed();
      },
    ],
    ["beforeMessageDisplay", hook(setDisplayHook)],
    ["beforeMessageSent", hook(setSendHook)],
    [
      "conversationExtensions:api",
      (value) => {
        const api = hostApiOf(value);
        if (api) {
          extensions.setApi(api);
        } else {
          note("conversationExtensions:api needs functions by name.");
        }
      },
    ],
    [
      "conversationFields",
      (value, done) => {
        void (async () => {
          await metadata.setFields(listOf(dataOf(value)));
          finish(done);
        })();
      },
    ],
    [
      "conversationMetadata",
      (value, done) => {
        setMetadata(dataOf(value), (next) => {
          state.metadata = next;
        });
        finish(done);
      },
    ],
    [
      "conversationTags",
      (value) => {
        state.tags = cleanTags(listOf(dataOf(value)));
      },
    ],
    [
      "cookies",
      (value) => {
        const level = levelOf(value);
        if (level) {
          messenger.setStorage(level);
        } else {
          note("Cookies can be set to 'all', 'functional' or 'none'.");
        }
      },
    ],
    [
      "customization",
      (value) => {
        customization.setLook(dataOf(value));
        core.changed();
      },
    ],
    [
      "locale",
      (value) => {
        const locale = dataOf(value);
        if (isLocale(locale)) {
          messenger.setLocale(locale);
        } else {
          note("The locale must be a BCP 47 language tag.");
        }
      },
    ],
    [
      "typingIndicator",
      (value) => {
        const { avatarUrl, name } = fieldsOf(dataOf(value));
        if (isText(name) && isText(avatarUrl)) {
          messenger.view?.setTyping(name);
        } else {
          note("The typing indicator needs a name and an avatarUrl.");
        }
      },
    ],
    [
      "userMetadata",
      (value, done) => {
        void (async () => {
          const next = dataOf(value);
          setMetadata(next, (accepted) => {
            state.userMetadata = accepted;
          });
          await messenger.saveUser();
          finish(done);
        })();
      },
    ],
    [
      "zIndex",
      (value) => {
        const next = dataOf(value);
        if (isNumber(next)) {
          messenger.setLayer(next);
        } else {
          note("The zIndex must be a number.");
        }
      },
    ],
  ]);
};

/** A failed call answers with the error alone. */
const answerPage = (
  callback: ZendeskCallback,
  error: Parameters<Answer>[0],
  result: Parameters<Answer>[1]
) => {
  if (error) {
    callPage(callback, error);
  } else {
    callPage(callback, error, result);
  }
};

const loginDone = (value: ZendeskArgument) => {
  const callback = callbackOf(value);
  return (error: Error | null) => {
    if (callback) {
      callPage(callback, error);
    }
  };
};

const optional = (value: ZendeskArgument): Answer => {
  const callback = callbackOf(value);
  return (error, result) => {
    if (callback) {
      setTimeout(() => answerPage(callback, error, result), 0);
    }
  };
};

/** The commands of `zE()` for a running messenger, by namespace and name. */
export const createCommands = (messenger: Messenger) => {
  const { config, core, login } = messenger;
  const { note, signal } = core;
  const requests = createRequests(messenger);
  let updating: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => clearTimeout(updating), {
    once: true,
  });

  const answerTo = (value: ZendeskArgument): Answer | undefined => {
    const callback = callbackOf(value);
    if (callback) {
      return (error, result) => {
        if (!signal.aborted) {
          setTimeout(() => answerPage(callback, error, result), 0);
        }
      };
    }
    note(needsFunction);
  };
  const respond =
    (
      run: (
        answer: Answer,
        first: Value,
        second: Value
      ) => Promise<void> | void,
      position: 1 | 2
    ): Method =>
    (...args) => {
      const answer = answerTo(args[position]);
      if (answer) {
        void run(answer, dataOf(args[0]), dataOf(args[1]));
      }
    };

  const main: Methods = new Map<string, Method>([
    [
      "close",
      () => {
        messenger.close();
      },
    ],
    [
      "fetchConversations",
      respond(
        (answer, offset) => requests.fetchConversations(offset, answer),
        1
      ),
    ],
    [
      "hide",
      () => {
        messenger.hide();
      },
    ],
    [
      "loginUser",
      (getToken, done) => {
        const callback = callbackOf(getToken);
        if (callback) {
          login.loginUser(
            (deliver) => callPage(callback, deliver),
            loginDone(done)
          );
        } else {
          note("messenger.loginUser needs a function that delivers a token.");
        }
      },
    ],
    [
      "logoutUser",
      () => {
        void login.logoutUser();
      },
    ],
    [
      "newConversation",
      respond(
        (answer, request) => requests.newConversation(request, answer),
        1
      ),
    ],
    [
      "open",
      () => {
        messenger.open("page");
      },
    ],
    [
      "render",
      (value, done) => {
        const callback = callbackOf(done);
        try {
          const places = placesOf(dataOf(value));
          setTimeout(() => {
            if (!signal.aborted) {
              messenger.place(places, () => {
                if (callback) {
                  callPage(callback, null);
                }
              });
            }
          }, 0);
        } catch (error) {
          if (!(error instanceof RenderFailedError)) {
            throw error;
          }
          if (callback) {
            setTimeout(() => callPage(callback, error), 0);
          } else {
            note(error.message);
          }
        }
      },
    ],
    [
      "resetWidget",
      (done) => {
        const callback = callbackOf(done);
        messenger.reset(() => {
          if (callback) {
            callPage(callback);
          }
        });
      },
    ],
    [
      "sendMessage",
      respond(
        (answer, message, id) => requests.sendMessage(message, id, answer),
        2
      ),
    ],
    [
      "show",
      () => {
        messenger.showLauncher();
      },
    ],
    [
      "updateUser",
      (value, done) => {
        clearTimeout(updating);
        const next = fieldsOf(dataOf(value));
        updating = setTimeout(() => {
          void messenger.updateUser(next);
        }, updateDelay);
        const callback = callbackOf(done);
        if (callback) {
          callPage(callback);
        }
      },
    ],
    [
      "useSessionAuth",
      (done) => {
        login.useSessionAuth(loginDone(done));
      },
    ],
  ]);
  const read: Methods = new Map<string, Method>([
    [
      "config",
      (value) => {
        const callback = callbackOf(value);
        if (callback) {
          // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
          callPage(callback, {
            canUserCreateMoreConversations: messenger.mayCreate(),
            multiConvoEnabled: config.many,
            // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Page code reads this field.
            launcherShape: config.launcher.outline,
          });
        } else {
          note(needsFunction);
        }
      },
    ],
  ]);
  const show: Methods = new Map<string, Method>([
    [
      "navigation",
      (value) => {
        const { options, screen } = fieldsOf(dataOf(value));
        messenger.navigate(
          textOf(screen) ?? "",
          textOf(fieldsOf(options).conversationId)
        );
      },
    ],
    [
      "newConversation",
      (value, done) => {
        void requests.showNew(dataOf(value), optional(done));
      },
    ],
    [
      "preConversation",
      (value, done) => {
        requests.preConversation(dataOf(value), optional(done));
      },
    ],
  ]);
  const start: Methods = new Map<string, Method>([
    [
      "voice",
      (line) => {
        const id = dataOf(line);
        messenger.call(textOf(id) ?? String(numberOf(id) ?? "default"));
      },
    ],
  ]);
  return new Map<string, Methods>([
    ["messenger", main],
    ["messenger:get", read],
    ["messenger:open", start],
    ["messenger:set", createSettings(messenger)],
    ["messenger:ui", show],
  ]);
};
export type Commands = ReturnType<typeof createCommands>;

/** Split a command. `messenger:set` also takes one object with several settings. */
export const splitCommand = (
  namespace: string,
  rest: readonly ZendeskArgument[]
): { name: string; args: ZendeskArgument[] }[] => {
  const [first, ...args] = rest;
  const data = dataOf(first);
  if (namespace === "messenger:set" && isFields(data)) {
    return Object.entries(data).map(([name, value]) => ({
      args: [value],
      name,
    }));
  }
  return [{ args, name: String(textOf(data) ?? "") }];
};
