import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { createApi } from "./commands.js";
import type { GorgiasApi } from "./commands.js";
import { createEvents } from "./events.js";
import type { GorgiasOptions } from "./options.js";
import { startRuntime } from "./runtime.js";
import type { Running } from "./runtime.js";
import { forgetStored } from "./stored.js";
import { land } from "./visit.js";

/**
 * Start and stop runs with consent, and keep the page API stable between them. The page
 * hears of each started chat through `onStarted`, unless a handler ended it first.
 */
export const createEngine = (
  options: GorgiasOptions,
  onStarted?: () => void
) => {
  const events = createEvents(options.onEvent);
  const { promise: ready, resolve: becomeReady } =
    Promise.withResolvers<GorgiasApi>();
  let running: Running | undefined;
  let settled: Promise<void> = Promise.resolve();
  let clearing: Promise<void> | undefined;
  /** The `destroy` handlers are running. */
  let isEnding = false;
  /** One of them asked for a new chat. */
  let isWanted = false;
  let dropped = Promise.withResolvers<false>();
  const api = createApi(events, () => running);
  const start = async (signal: AbortSignal) => {
    if (clearing) {
      // A new start must not read or write what is still being deleted.
      await clearing;
    }
    if (signal.aborted) {
      return;
    }
    const own = events.during(signal);
    const next = await startRuntime(options, own, signal);
    if (!next || signal.aborted) {
      return;
    }
    running = next;
    own.emit("ready");
    if (signal.aborted) {
      return;
    }
    becomeReady(api);
    land(next, options);
    // Calls that waited for the chat come first.
    await ready;
    if (!signal.aborted) {
      onStarted?.();
    }
  };
  const gate = consentGate((signal) => {
    signal.addEventListener(
      "abort",
      () => {
        if (running) {
          running = undefined;
          events.emit("destroy");
        }
      },
      { once: true }
    );
    settled = start(signal);
  });
  // A denied start only waits. It says nothing about data from earlier visits.
  gate.consent(options.consent ?? true);
  const forget = async () => {
    const task = forgetStored();
    clearing = task;
    await task;
    if (clearing === task) {
      clearing = undefined;
    }
  };
  const isReady = async () => {
    await ready;
    return true;
  };
  return {
    api,
    consent(granted: boolean) {
      if (isEnding) {
        // The gate cannot start again before it has finished ending.
        isWanted = granted;
        return;
      }
      if (granted) {
        gate.consent(true);
        return;
      }
      isWanted = false;
      isEnding = true;
      gate.consent(false);
      isEnding = false;
      dropped.resolve(false);
      dropped = Promise.withResolvers<false>();
      // A denial deletes what is stored, also after disposal.
      void forget();
      if (isWanted) {
        gate.consent(true);
      }
    },
    dispose() {
      running?.leave();
      gate.dispose();
      events.clear();
      dropped.resolve(false);
    },
    /** Resolves once the chat is on the page, or when nothing is running. */
    flush: () => settled,
    ready,
    get running() {
      return running !== undefined;
    },
    /** Resolves with false when consent or the chat ends before the first start. */
    whenReady: () => Promise.race([isReady(), dropped.promise]),
  };
};

/**
 * A Gorgias chat without page globals. Calls before the first start wait for it. A
 * withdrawal of consent drops the calls that wait, and after a start also later ones.
 */
export const createGorgias = (options: GorgiasOptions) => {
  const engine = createEngine(options);
  const { api, ready } = engine;
  let started = engine.running;
  const markStarted = async () => {
    await ready;
    started = true;
  };
  void markStarted();
  const wait = async (task: (chat: GorgiasApi) => Promise<void> | void) => {
    if (!started && !(await engine.whenReady())) {
      return;
    }
    await task(api);
  };
  return {
    /** Every method of the page API. Those with a result need a started chat. */
    api,
    /** Read the cart of a Shopify store that has no Ajax API on this page. */
    captureCart: (cart: Fields) =>
      wait(({ captureShopifyCart }) => captureShopifyCart(cart)),
    captureEmail: (email: string) =>
      wait(({ captureUserEmail }) => captureUserEmail(email)),
    close: () => wait(({ close }) => close()),
    consent: engine.consent,
    dispose: engine.dispose,
    flush: engine.flush,
    hide: () => wait(({ hideChat }) => hideChat(true)),
    off: api.off,
    on: api.on,
    open: () => wait(({ open }) => open()),
    ready,
    send: (message: string, metadata?: Fields) =>
      wait(({ sendMessage }) => sendMessage(message, metadata)),
    show: () => wait(({ hideChat }) => hideChat(false)),
  };
};
