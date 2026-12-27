import { isCallable } from "@ownside/core/callable";
import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { createApi } from "./api.js";
import { botHeaders } from "./bot.js";
import { createCommands } from "./commands.js";
import { partOf } from "./context.js";
import type { Context } from "./context.js";
import { createEvents } from "./events.js";
import type { FrontChatListener } from "./events.js";
import { readSetup } from "./options.js";
import type {
  Argument,
  FrontChatIdentity,
  FrontChatInit,
  FrontChatOptions,
  Inset,
  PageGlobals,
} from "./options.js";
import { createRecord } from "./record.js";
import { createReports } from "./reports.js";
import { start, watchPage } from "./session.js";
import { createSound } from "./sound.js";
import { createState } from "./state.js";
import { createTitleFlash } from "./title-flash.js";
import { createView } from "./view.js";

type EngineOptions = Pick<FrontChatOptions, "consent" | "labels" | "storage">;

export const createContext = (
  chatId: string,
  init: FrontChatInit,
  options: EngineOptions,
  {
    events,
    lifetime,
    memory,
    page,
  }: {
    events: Context["events"];
    lifetime: AbortSignal;
    memory: Map<string, string>;
    page: PageGlobals;
  }
): Context => {
  const setup = readSetup(init, page);
  const context: Context = {
    activity: { visits: 0 },
    api: createApi({
      botHeaders: () => botHeaders(context),
      region: () => context.state.settings?.region ?? "",
      signal: (lasting) => (lasting ? lifetime : context.session.signal),
      token: () => context.state.token,
    }),
    atTop: () => true,
    chatId,
    events,
    lifetime,
    loads: { at: 0, busy: false },
    overrides: options.labels ?? {},
    read: { time: 0 },
    record: createRecord(options.storage ?? true, memory, lifetime),
    render() {
      // Nothing is on the page yet.
    },
    reports: createReports(
      () => context.api,
      () => ({
        conversation: context.state.conversation,
        token: context.state.token,
      }),
      lifetime
    ),
    session: partOf(lifetime),
    setup,
    sound: createSound(),
    state: createState(),
    timers: new Map(),
    title: createTitleFlash(lifetime),
    typed: { again: false, last: 0, sent: 0 },
  };
  return context;
};

/** Run the widget while consent lasts, and keep the page API stable between runs. */
export const createEngine = (
  options: EngineOptions,
  page: () => PageGlobals = () => ({})
) => {
  const events = createEvents();
  let context: Context | undefined;
  let widget: AbortController | undefined;
  let given: FrontChatInit | undefined;
  /** Without browser storage, the visitor is known until the page closes. */
  const memory = new Map<string, string>();
  let signal: AbortSignal | undefined;
  let work: Promise<void> = Promise.resolve();

  const launch = async (init: FrontChatInit) => {
    if (!signal) {
      return;
    }
    const { chatId } = readSetup(init, page());
    if (!chatId) {
      console.warn("[Front] Please pass a `chatId` or a `FCSP` variable.");
      return;
    }
    // Each init builds the widget again, as a page does after a sign-in.
    if (widget) {
      widget.abort();
      events.clear();
    }
    widget = partOf(signal);
    const lifetime = widget.signal;
    const running = createContext(chatId, init, options, {
      events,
      lifetime,
      memory,
      page: page(),
    });
    context = running;
    running.render = createView(running, init.colorScheme).render;
    watchPage(running);
    lifetime.addEventListener("abort", () => running.sound.dispose(), {
      once: true,
    });
    await start(running);
    if (context === running && running.state.ready) {
      // oxlint-disable-next-line no-use-before-define -- Commands start the widget, and the widget releases them.
      commands.drain();
    }
  };
  const commands = createCommands({
    context: () => context,
    events,
    init(argument: Argument) {
      const isOptions = !isCallable(argument) && argument instanceof Object;
      // SAFETY: The fields are read one by one, and values of a wrong type are dropped.
      const init = (isOptions ? argument : {}) as FrontChatInit;
      if (!given || readSetup(init, page()).chatId) {
        given = init;
      }
      work = launch(init);
    },
  });
  const gate = consentGate((next) => {
    signal = next;
    next.addEventListener(
      "abort",
      () => {
        context = undefined;
        signal = undefined;
        widget = undefined;
      },
      { once: true }
    );
    if (given) {
      work = launch(given);
    }
  });
  /** A denial removes what this and earlier visits stored, also without a grant before. */
  const consent = (granted: boolean) => {
    gate.consent(granted);
    if (!granted) {
      memory.clear();
      createRecord(true).erase();
    }
  };
  // Without consent on load the answer is only missing, so nothing is removed.
  if (options.consent ?? true) {
    gate.consent(true);
  }
  return {
    command: commands.run,
    consent,
    dispose() {
      gate.dispose();
      events.clear();
    },
    /** Resolves once the widget loaded and the waiting commands ran. */
    async flush() {
      if (gate.active) {
        await work;
      }
    },
  };
};

/** A Front chat without page globals. */
export const createFrontChat = (options: FrontChatOptions) => {
  const { chatId, consent, labels, storage, ...init } = options;
  if (!chatId.trim()) {
    throw new TypeError("Front Chat needs a chatId.");
  }
  const engine = createEngine({
    ...(consent !== undefined && { consent }),
    ...(labels && { labels }),
    ...(storage !== undefined && { storage }),
  });
  const { command } = engine;
  command("init", { ...init, chatId });
  const listen = (name: string, listener: FrontChatListener) => {
    const stop = command(name, listener);
    return () => {
      if (name === "onUnreadChange") {
        command("offUnreadChange", listener);
      } else if (isCallable(stop)) {
        stop();
      }
    };
  };
  return {
    command,
    consent: engine.consent,
    dispose: engine.dispose,
    flush: engine.flush,
    hide() {
      command("hide");
    },
    /** Describe the visitor. Only the given details change. */
    identify(visitor: FrontChatIdentity) {
      command("identity", visitor);
    },
    onFormSubmit: (listener: FrontChatListener) =>
      listen("onContactFormSubmit", listener),
    onInboundMessage: (listener: FrontChatListener) =>
      listen("onInboundMessageReceived", listener),
    onUnreadChange: (listener: FrontChatListener) =>
      listen("onUnreadChange", listener),
    onVisibilityChange: (listener: FrontChatListener) =>
      listen("onWindowVisibilityChanged", listener),
    /** End the current conversation and begin a new one. */
    restart() {
      command("restart");
    },
    setPageInset({ bottom, left, right, top }: Inset) {
      command("setPageInset", { bottom, left, right, top });
    },
    show() {
      command("show");
    },
    showHistory() {
      command("navigate", { route: "conversationHistory" });
    },
    /** Remove the widget. With `clearSession` the browser forgets the visitor. */
    shutdown({ clearSession = false }: { clearSession?: boolean } = {}) {
      const params: Fields = { clearSession };
      command("shutdown", params);
    },
    get unreadCount() {
      return Number(command("unread_count"));
    },
    get userId() {
      const id = command("user_id");
      return id === undefined ? undefined : String(id);
    },
  };
};
