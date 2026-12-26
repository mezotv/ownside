import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";

import { createHydration } from "./hydration.js";
import type { Usage } from "./usage.js";

const defaultInterval = 20;
const recheckDelay = 16;

export interface SelectorOptions {
  /** Stop after the first element. */
  once?: boolean;
  onTimeout?: (() => void) | null;
  /** Milliseconds, or a function that says whether the time is over. */
  timeout?: number | (() => boolean) | null;
}
export interface InternalOptions extends SelectorOptions {
  /** Leave markup alone until the framework of the page has taken it over. */
  waitForHydration?: boolean;
}
const nothing = () => {
  // Pages can keep these tools longer than consent lasts.
};
type ElementHandler = (element: Element) => void;

export const isSelector = (selector: string) => {
  try {
    document.querySelector(selector);
    return true;
  } catch {
    return false;
  }
};

/** Tools that watch the page. One mutation observer serves every selector. */
export const createObserver = (signal: AbortSignal, usage: Usage) => {
  const hydration = createHydration();
  const checks = new Map<symbol, () => void>();
  const root = { attributes: true, childList: true, subtree: true };
  let mutations: MutationObserver | undefined;
  const connect = () => mutations?.observe(document.documentElement, root);
  const watch = (id: symbol, check: () => void) => {
    mutations ??= new MutationObserver(() => {
      // Changes that the handlers make must not call them again.
      mutations?.disconnect();
      for (const task of checks.values()) {
        task();
      }
      if (checks.size) {
        connect();
      }
      usage.observe("mutation_observer_invocation");
    });
    checks.set(id, check);
    connect();
  };
  signal.addEventListener("abort", () => {
    checks.clear();
    mutations?.disconnect();
  });

  const observe = (
    selector: string,
    handler: ElementHandler,
    options: InternalOptions = {}
  ) => {
    if (signal.aborted) {
      return nothing;
    }
    const { onTimeout, once, timeout = null, waitForHydration } = options;
    const seen = new WeakSet<Element>();
    const startTime = Date.now();
    let matched = 0;
    let isBlocked = false;
    let hasRecheck = false;
    let active = true;
    const isOver = () =>
      isCallable(timeout)
        ? timeout()
        : timeout !== null && Date.now() - startTime > timeout;
    const id = Symbol(selector);
    const stop = () => {
      active = false;
      checks.delete(id);
      if (!checks.size) {
        mutations?.disconnect();
      }
    };
    const check = () => {
      if (!active) {
        return;
      }
      if (!isBlocked && isOver()) {
        if (!matched) {
          onTimeout?.();
        }
        stop();
        return;
      }
      const open = [...document.querySelectorAll(selector)].filter(
        (element) => !seen.has(element)
      );
      const ready = waitForHydration
        ? open.filter((element) => hydration.isReady(element, startTime))
        : open;
      isBlocked = ready.length < open.length;
      for (const element of ready) {
        seen.add(element);
        matched += 1;
        handler(element);
        if (once) {
          stop();
        }
        // A handler can end consent while other elements still wait.
        if (!active || signal.aborted) {
          return;
        }
      }
      if (isBlocked && !hasRecheck) {
        hasRecheck = true;
        later(signal, recheckDelay, () => {
          hasRecheck = false;
          check();
        });
      }
      usage.observe("match_selector_invocation");
    };
    watch(id, check);
    later(signal, 0, check);
    return stop;
  };
  const observeSelector = (
    selector: string,
    handler: ElementHandler,
    options?: SelectorOptions
  ) => {
    if (!isSelector(selector)) {
      throw new Error(
        "observeSelector expects a valid css selector as its first argument"
      );
    }
    if (!isCallable(handler)) {
      throw new TypeError(
        "observeSelector expects a function as its second argument"
      );
    }
    if (options && !(options instanceof Object)) {
      throw new TypeError(
        "observeSelector expects an object as its third argument"
      );
    }
    return observe(selector, handler, options);
  };
  const poll = (task: () => void, interval: number = defaultInterval) =>
    every(signal, interval, () => {
      task();
      usage.observe("polling_invocation");
    });
  return {
    hydration,
    observe,
    observeSelector,
    onUrlChange(listener: (url: string) => void) {
      if (signal.aborted) {
        return nothing;
      }
      const report = () => listener(location.href);
      const stopped = new AbortController();
      const options = { signal: AbortSignal.any([signal, stopped.signal]) };
      window.addEventListener("popstate", report, options);
      window.addEventListener("hashchange", report, options);
      const restore = observeHistory(history, report);
      options.signal.addEventListener("abort", restore, { once: true });
      return () => stopped.abort();
    },
    poll,
    waitForElement(selector: string) {
      const { promise, resolve } = Promise.withResolvers<Element>();
      observeSelector(selector, resolve, { once: true });
      return promise;
    },
    waitUntil(condition: () => boolean): Promise<null> {
      const { promise, resolve } = Promise.withResolvers<null>();
      if (condition()) {
        resolve(null);
        return promise;
      }
      const stop = poll(() => {
        if (condition()) {
          stop();
          resolve(null);
        }
      });
      return promise;
    },
  };
};
export type Observer = ReturnType<typeof createObserver>;
