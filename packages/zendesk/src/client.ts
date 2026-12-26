import { quietly } from "@ownside/core/async";
import { consentGate } from "@ownside/core/client";
import { fieldsOf, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  createCommands,
  createListeners,
  levelOf,
  splitCommand,
} from "./commands.js";
import type { Commands, ZendeskResult } from "./commands.js";
import { readConfig } from "./config.js";
import type { ZendeskConfig } from "./config.js";
import type { Hooks } from "./core.js";
import { ZendeskError } from "./errors.js";
import { createEvents } from "./events.js";
import type { EventName, ZendeskListener } from "./events.js";
import { createMessenger } from "./messenger.js";
import type { Messenger } from "./messenger.js";
import { checkOptions } from "./options.js";
import type { ZendeskOptions, ZendeskStorage } from "./options.js";
import { callbackOf, callPage, dataOf } from "./page-calls.js";
import type {
  ZendeskArgument,
  ZendeskCommand,
  ZendeskRequest,
} from "./page-calls.js";
import { createStore } from "./store.js";
import type { Store } from "./store.js";
import { bodyOf, configOrigin } from "./wire.js";

const documentation =
  "https://developer.zendesk.com/embeddables/docs/zendesk-sdk-for-web/getting_started";
/** Settings that add to earlier ones. Of the others only the last one counts. */
const additive = new Set(["behavior", "customization"]);

interface EngineExtras {
  /** Commands that ran before this package took over. */
  queue?: readonly ZendeskCommand[];
  /** When the page made the queue. */
  startedAt?: number | undefined;
  /** The page places the messenger itself. */
  waitsForPlace?: boolean;
  namespace?: string | undefined;
}
class UnknownCommandError extends Error {
  override name = "UnknownCommandError";
}

const note = (message: string) => {
  console.warn(`Zendesk: ${message}`);
};

/** The account's own host describes the messenger too. Only its time counts. */
const measure = async (
  current: Messenger,
  host: string,
  signal: AbortSignal
) => {
  const started = Date.now();
  const response = await fetch(`https://${host}/embeddable/config`, {
    signal,
  });
  await bodyOf(response, signal);
  if (Math.random() <= 0.1) {
    current.analytics.usage("configLoadTime", {
      configLoadTime: Date.now() - started,
    });
  }
};

const skips = () =>
  // SAFETY: Page code may set this flag, and only its truth is read.
  Boolean((window as { zESkipWebWidget?: Value }).zESkipWebWidget) ||
  /Googlebot/u.test(navigator.userAgent);

/** Own the messenger. Consent starts it and withdrawal ends it. */
export const createEngine = (
  given: ZendeskOptions,
  extras: EngineExtras = {}
) => {
  const options = checkOptions(given);
  const { namespace, queue = [], startedAt, waitsForPlace = false } = extras;
  const events = createEvents();
  const hooks: Hooks = {};
  let held: ZendeskCommand[] = [...queue];
  /** Settings of the page. A later grant applies them again. */
  let kept: ZendeskCommand[] = [];
  let messenger: Messenger | undefined;
  let commands: Commands | undefined;
  let store: Store | undefined;
  let killed = false;
  let disposed = false;
  /** Commands of the typed client that Zendesk has not answered. */
  const asked = new Map<ZendeskCommand, (reason: Error) => void>();
  let idle = Promise.withResolvers<null>();
  const listeners = createListeners(
    events,
    () => messenger?.unread() ?? 0,
    note
  );

  const loadConfig = async (
    signal: AbortSignal
  ): Promise<ZendeskConfig | undefined> => {
    if (options.configuration) {
      return readConfig(options.configuration);
    }
    const response = await fetch(`${configOrigin}/compose/${options.key}`, {
      signal,
    });
    return response.ok
      ? readConfig(parseFields(await bodyOf(response, signal)) ?? {})
      : undefined;
  };
  const remember = (command: ZendeskCommand) => {
    const [, name] = command;
    kept = [
      ...kept.filter(
        ([, known]) => known !== name || additive.has(String(name))
      ),
      command,
    ];
  };

  const runOne = (
    namespaceName: string,
    name: string,
    args: ZendeskArgument[]
  ): ZendeskResult => {
    const method =
      namespaceName === "messenger:on"
        ? listeners.get(name)
        : commands?.get(namespaceName)?.get(name);
    if (!method) {
      throw new UnknownCommandError(
        `\nMethod ${namespaceName}.${name} does not exist.\n\nCheck out the Developer API docs to make sure you're implementing it correctly, ${documentation}\n`
      );
    }
    if (namespaceName === "messenger:set") {
      remember([namespaceName, name, ...args]);
    }
    const result = method(...args);
    messenger?.analytics.api(
      `${namespaceName}.${name}`,
      args.map((value) =>
        callbackOf(value) ? "<callback function>" : dataOf(value)
      )
    );
    return result;
  };
  const run = ([first, ...rest]: ZendeskCommand): ZendeskResult => {
    const callback = callbackOf(first);
    if (callback) {
      callPage(callback);
      return;
    }
    const namespaceName = isText(dataOf(first)) ? String(first) : "";
    let result: ZendeskResult;
    for (const { args, name } of splitCommand(namespaceName, rest)) {
      result = runOne(namespaceName, name, args);
    }
    return result;
  };
  const replay = (list: readonly ZendeskCommand[]) => {
    for (const command of list) {
      try {
        run(command);
      } catch (error) {
        // One wrong command must not stop those after it.
        note(error instanceof Error ? error.message.trim() : String(error));
      }
    }
  };

  const start = async (signal: AbortSignal) => {
    const config = await loadConfig(signal);
    if (signal.aborted) {
      return;
    }
    if (!config) {
      note(
        "This key has no messaging configuration. The classic Web Widget and Zopim chat are not supported."
      );
      return;
    }
    store = createStore(options.storage ?? "all", namespace);
    messenger = createMessenger({
      config,
      events,
      hooks,
      note,
      onKill() {
        killed = true;
        messenger?.kill();
      },
      options,
      signal,
      startedAt,
      store,
    });
    if (!waitsForPlace) {
      messenger.place();
    }
    commands = createCommands(messenger);
    const pending = [...kept, ...held];
    held = [];
    kept = [];
    replay(pending);
    messenger.start();
    void quietly(measure(messenger, config.host, signal));
  };
  /** A refusal of storage deletes at once, although the command itself waits. */
  const refuseStorage = ([first, ...rest]: ZendeskCommand) => {
    if (dataOf(first) !== "messenger:set") {
      return;
    }
    for (const { args, name } of splitCommand("messenger:set", rest)) {
      const level = name === "cookies" ? levelOf(args[0]) : undefined;
      if (level === "none") {
        createStore("none", namespace).clear();
      } else if (level === "functional") {
        createStore("none", namespace).setLevel("functional");
      }
    }
  };
  /** Fail what cannot be answered any more. Held commands still can. */
  const abandon = (message: string) => {
    for (const [command, reject] of asked) {
      if (!held.includes(command)) {
        asked.delete(command);
        reject(new DOMException(message, "AbortError"));
      }
    }
  };
  const gate = consentGate((signal) => {
    idle = Promise.withResolvers<null>();
    const { resolve } = idle;
    signal.addEventListener(
      "abort",
      () => {
        messenger = undefined;
        commands = undefined;
        resolve(null);
        abandon("Consent ended before Zendesk answered.");
      },
      { once: true }
    );
    if (skips()) {
      resolve(null);
      return;
    }
    void (async () => {
      await quietly(start(signal));
      resolve(null);
    })();
  });
  gate.consent(options.consent ?? true);
  if (!gate.active) {
    for (const command of queue) {
      refuseStorage(command);
    }
  }

  const accept = (command: ZendeskCommand): ZendeskResult => {
    if (killed) {
      throw new Error("The Zendesk messenger is temporarily unavailable.");
    }
    if (commands) {
      return run(command);
    }
    if (!gate.active) {
      refuseStorage(command);
    }
    if (!disposed) {
      held.push(command);
    }
  };

  return {
    /** Run a command now, or keep it until the messenger is there. */
    api: (...command: ZendeskCommand) => accept(command),
    /** Turn a command with a callback into a promise. */
    async ask(...request: ZendeskCommand) {
      const { promise, reject, resolve } = Promise.withResolvers<Fields>();
      const command: ZendeskCommand = [
        ...request,
        (problem: Error | Fields | null, result?: Value) => {
          asked.delete(command);
          if (problem instanceof Error) {
            reject(problem);
          } else if (problem) {
            reject(new ZendeskError(problem));
          } else {
            resolve(fieldsOf(result));
          }
        },
      ];
      asked.set(command, reject);
      try {
        accept(command);
      } catch (error) {
        asked.delete(command);
        throw error;
      }
      if (disposed) {
        abandon("This Zendesk client was disposed of.");
      }
      return await promise;
    },
    /** Withdrawn consent removes the messenger and everything it stored. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        // Without a configuration, an earlier visit may still have stored data.
        (store ?? createStore("none", namespace)).clear();
        store = undefined;
      }
    },
    dispose() {
      disposed = true;
      held = [];
      kept = [];
      gate.dispose();
      events.clear();
      abandon("This Zendesk client was disposed of.");
    },
    events,
    /** Resolves when the messenger started and its reports are on their way. */
    async flush() {
      if (gate.active) {
        await idle.promise;
        await messenger?.flush();
      }
    },
    unread: () => messenger?.unread() ?? 0,
  };
};

export interface ZendeskMessage {
  text: string;
  metadata?: Fields;
  attachments?: readonly File[];
}

const contentOf = ({ attachments, metadata, text }: ZendeskMessage) => ({
  content: { text, type: "text" },
  ...(metadata && { metadata }),
  ...(attachments && { attachments }),
});

/** A Zendesk messenger without page globals. */
export const zendeskMessenger = (options: ZendeskOptions) => {
  const engine = createEngine(options);
  const { api, ask, events } = engine;
  return {
    close: () => api("messenger", "close"),
    /** Run any command that `zE()` knows. */
    command: api,
    consent: engine.consent,
    dispose: engine.dispose,
    /** Conversations of the visitor, ten at a time. */
    fetchConversations: (offset = 0) =>
      ask("messenger", "fetchConversations", offset),
    flush: engine.flush,
    hide: () => api("messenger", "hide"),
    /** Sign the visitor in. The function returns a token from your server. */
    login: (getToken: () => Promise<string>) =>
      ask("messenger", "loginUser", (deliver: (token: string) => void) => {
        void (async () => {
          deliver((await quietly(getToken())) ?? "");
        })();
      }),
    logout: () => api("messenger", "logoutUser"),
    newConversation: (request: ZendeskRequest = {}) =>
      ask("messenger", "newConversation", request),
    on: (name: EventName, listener: ZendeskListener) =>
      events.listen(name, listener),
    /** Runs at once with the current number, and again when it changes. */
    onUnread(listener: (count: number) => void) {
      events.counters.add(listener);
      listener(engine.unread());
      return () => {
        events.counters.delete(listener);
      };
    },
    open: () => api("messenger", "open"),
    /** Send a message in a conversation of the visitor. */
    send: (conversationId: string, message: ZendeskMessage) =>
      ask("messenger", "sendMessage", contentOf(message), conversationId),
    /** Change settings that `zE("messenger:set", …)` accepts. */
    set: (settings: Fields) => api("messenger:set", settings),
    show: () => api("messenger", "show"),
    storage: (level: ZendeskStorage) => api("messenger:set", "cookies", level),
  };
};
