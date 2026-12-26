import { consentGate } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createCommands, dataOf } from "./commands.js";
import type { IntercomArgument, IntercomCommand } from "./commands.js";
import { forgetVisitor } from "./cookies.js";
import type { Stored } from "./cookies.js";
import { createEvents } from "./events.js";
import type { IntercomHandler } from "./events.js";
import { checkOptions } from "./options.js";
import type { IntercomOptions, IntercomSettings } from "./options.js";
import { startRuntime } from "./runtime.js";
import type { Runtime } from "./runtime.js";
import { clearStored } from "./stored.js";

const crawler =
  /bot\b|crawl|spider|slurp|lighthouse|pagespeed|prerender|yandex|baidu/iu;

interface EngineExtras {
  /** Commands that ran before this package took over. */
  queue?: readonly IntercomCommand[];
}

/** Commands that decide themselves whether the messenger starts. */
const startNames = new Set(["boot", "shutdown"]);

/** Own the visitor sessions. Consent starts the first one and ends the last one. */
export const createEngine = (
  given: IntercomOptions,
  { queue = [] }: EngineExtras = {}
) => {
  let options = checkOptions(given);
  const events = createEvents();
  let pageSettings: Fields = { app_id: options.appId, ...options.settings };
  /** Commands that came while nothing may run. */
  let held: IntercomCommand[] = [...queue];
  let waiting: ((runtime: Runtime) => void)[] = [];
  let run: AbortController | undefined;
  let runtime: Runtime | undefined;
  /** Kept over a shutdown, as in Intercom's script. */
  const stored: Stored = {};
  let booted = false;
  /** What the visitor's settings are now, for a boot after a new grant. */
  let latest: Fields = { ...options.settings };
  /** The page shut the messenger down, or booted it disabled. */
  let stopped = false;
  /** Lasts from a grant to the withdrawal, over a shutdown by the page. */
  let permission = AbortSignal.abort();
  let idle = Promise.withResolvers<null>();

  const stop = () => {
    run?.abort();
    run = undefined;
    runtime = undefined;
    waiting = [];
  };
  const current = () => {
    if (!runtime) {
      const controller = new AbortController();
      run = controller;
      const started = () => {
        const tasks = waiting;
        waiting = [];
        for (const task of tasks) {
          if (runtime) {
            task(runtime);
          }
        }
        idle.resolve(null);
      };
      runtime = startRuntime(
        options,
        events,
        stored,
        controller.signal,
        started,
        (name, value) => {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          command(name, value);
        },
        permission
      );
    }
    return runtime;
  };

  /** Nothing is left to wait for after a boot, whether or not it succeeded. */
  const begin = async (settings: Fields) => {
    const { resolve } = idle;
    await current().boot(settings);
    resolve(null);
  };

  const command = createCommands({
    appId: () => options.appId,
    boot(settings) {
      const { app_id: next } = settings;
      if (next && String(next) !== options.appId) {
        stop();
        events.clear();
        options = checkOptions({ ...options, appId: String(next) });
        pageSettings = {};
        latest = {};
        booted = false;
      }
      pageSettings = {
        ...pageSettings,
        ...settings,
        app_id: options.appId,
        disabled: settings.disabled === true,
      };
      latest = { ...latest, ...settings, disabled: false };
      stopped = pageSettings.disabled === true;
      if (stopped) {
        return;
      }
      const first = !booted;
      booted = true;
      if (first) {
        void begin(settings);
      } else {
        current().update(settings);
      }
    },
    events,
    runtime: () => runtime,
    settings: () => {
      const { disabled, ...settings } = pageSettings;
      return disabled ? pageSettings : settings;
    },
    shutdown(clear) {
      latest = {};
      stopped = true;
      runtime?.close(clear);
      stop();
      events.clear();
      idle.resolve(null);
    },
    update(settings) {
      latest = { ...latest, ...settings };
      stopped = false;
      current().update(settings);
    },
    whenReady(task) {
      if (runtime?.ready) {
        task(runtime);
      } else {
        waiting.push(task);
      }
    },
  });

  const gate = consentGate((signal) => {
    idle = Promise.withResolvers<null>();
    permission = signal;
    signal.addEventListener(
      "abort",
      () => {
        stop();
        idle.resolve(null);
      },
      { once: true }
    );
    if (crawler.test(navigator.userAgent)) {
      idle.resolve(null);
      return;
    }
    const pending = held;
    held = [];
    booted = false;
    // The page decides about the start itself with these commands.
    const starts = !stopped && !pending.some(([name]) => startNames.has(name));
    const settings = latest;
    for (const item of pending) {
      command(...item);
    }
    if (starts) {
      command("boot", settings);
    }
  });
  /** Run a command now, or keep it until the visitor agrees. */
  const api = (name: string, ...args: IntercomArgument[]) => {
    if (gate.active) {
      return command(name, ...args);
    }
    if (name === "getSettings" || name === "version") {
      return command(name, ...args);
    }
    if (name === "boot") {
      // With consent, the messenger already had these settings by now.
      const settings = fieldsOf(dataOf(args[0]));
      const { app_id: next = options.appId } = settings;
      if (String(next) === options.appId) {
        held.push([
          name,
          { ...options.settings, disabled: false, ...settings },
        ]);
        return;
      }
    }
    held.push([name, ...args]);
  };
  gate.consent(options.consent ?? true);

  return {
    api,
    /** Withdrawn consent removes the messenger and all that it stored. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        forgetVisitor();
        clearStored();
        stored.session = undefined;
        stored.visitor = undefined;
      }
    },
    dispose() {
      gate.dispose();
      events.clear();
      held = [];
    },
    /** Resolves when the first ping was answered and the usage metrics are sent. */
    async flush() {
      if (gate.active) {
        await idle.promise;
        await runtime?.metrics.flush();
      }
    },
  };
};

export interface Visitor {
  attributes?: Fields;
  company?: { id: string; name?: string } & Fields;
  email?: string;
  name?: string;
  userHash?: string;
  userId?: string;
  /** A signed token that replaces `userHash`. */
  jwt?: string;
}
const eventNames = {
  calendarDisplayed: "onCalendarDisplayed",
  conversationChange: "onConversationChange",
  conversationEnd: "onConversationEnd",
  conversationStart: "onConversationStart",
  email: "onUserEmailSupplied",
  error: "onError",
  hide: "onHide",
  meetingBooked: "onMeetingBooked",
  show: "onShow",
  unread: "onUnreadCountChange",
} as const;

/** An Intercom messenger without page globals. */
export const intercomMessenger = (options: IntercomOptions) => {
  const engine = createEngine(options);
  const { api } = engine;
  return {
    command: api,
    consent: engine.consent,
    dispose: engine.dispose,
    flush: engine.flush,
    hide: () => {
      void api("hide");
    },
    /** Describe the visitor. The service decides whether the identity is valid. */
    identify({
      attributes,
      company,
      email,
      jwt,
      name,
      userHash,
      userId,
    }: Visitor) {
      const settings = {
        ...attributes,
        company,
        email,
        intercom_user_jwt: jwt,
        name,
        user_hash: userHash,
        user_id: userId,
      };
      api(
        "update",
        Object.fromEntries(
          Object.entries(settings).filter(([, value]) => value !== undefined)
        )
      );
    },
    on(event: keyof typeof eventNames, handler: IntercomHandler) {
      api(eventNames[event], handler);
    },
    openConversation: (id: string) => {
      void api("showConversation", id);
    },
    send: (text: string) => {
      void api("startConversation", text);
    },
    show: () => {
      void api("show");
    },
    shutdown: () => {
      void api("shutdown");
    },
    track: (event: string, metadata?: Fields) => {
      void api("trackEvent", event, metadata);
    },
    update: (settings: IntercomSettings = {}) => {
      void api("update", settings);
    },
  };
};
