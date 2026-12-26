import type { Tracker } from "./tracker.js";
import type { Argument, Plugin, PluginContext, RegisterHook } from "./types.js";
import { readParameter } from "./url.js";

export type Handler = (this: Window, ...values: never[]) => void;

export const reportError = (message: string) => {
  console.error(message);
};

/** What all trackers on one page share. */
export class Page {
  readonly #controller = new AbortController();
  readonly #counters = new Map<string, number>();
  readonly #handlers = new Map<string, Handler[]>();
  #nonce: string | undefined;
  readonly plugins = new Map<string, Plugin>();
  readonly clickTargets = new WeakSet<Element>();
  /** The trackers that receive queued calls. */
  trackers: Tracker[] = [];
  /** Every tracker, also those that the page created for itself. */
  created: Tracker[] = [];
  /** New trackers wait for consent. The package's own option sets this. */
  requiresConsent = false;
  /**
   * New trackers wait for the visitor's first decision. Until then they delete
   * nothing that an earlier page stored.
   */
  undecided = false;
  /** The page's queue must not grant what the option has just denied. */
  installing = false;
  unloading = false;

  get signal() {
    return this.#controller.signal;
  }

  /** The value of a check that Matomo's setup screen starts in a new window. */
  get installCheck() {
    if (this.#nonce === undefined) {
      const value = readParameter(
        window.location.href,
        "tracker_install_check"
      );
      this.#nonce = /^[a-f\d]{32}$/iu.test(value) ? value : "";
    }
    return this.#nonce;
  }

  count(name: string) {
    const next = (this.#counters.get(name) ?? -1) + 1;
    this.#counters.set(name, next);
    return next;
  }

  on(event: string, handler: Handler) {
    this.#handlers.set(event, [...(this.#handlers.get(event) ?? []), handler]);
  }

  off(event: string, handler: Handler) {
    const handlers = this.#handlers.get(event) ?? [];
    this.#handlers.set(
      event,
      handlers.filter((entry) => entry !== handler)
    );
  }

  handlers(event: string) {
    return this.#handlers.get(event) ?? [];
  }

  trigger(
    event: string,
    values: readonly (Argument | Tracker)[] = [],
    context: Window = window
  ) {
    for (const handler of this.handlers(event)) {
      // SAFETY: Who triggers an event decides which values its handlers get.
      (handler as (...values: readonly (Argument | Tracker)[]) => void).apply(
        context,
        [...values]
      );
    }
  }

  /** Run a method of every plugin and join the parameters that they return. */
  run(method: string, context: PluginContext = {}, register?: RegisterHook) {
    let result = "";
    for (const plugin of this.plugins.values()) {
      result += plugin[method]?.(context, register) || "";
    }
    return result;
  }

  listen<Name extends keyof WindowEventMap>(
    target: EventTarget,
    name: Name,
    listener: (event: WindowEventMap[Name]) => void,
    capture = false
  ) {
    // SAFETY: The browser passes the event type that belongs to the name.
    target.addEventListener(name, listener as EventListener, {
      capture,
      signal: this.signal,
    });
  }

  later(delay: number, task: () => void) {
    const { signal } = this;
    return setTimeout(() => {
      if (!signal.aborted) {
        task();
      }
    }, delay);
  }

  whenLoaded(task: () => void) {
    if (document.readyState === "complete") {
      task();
    } else {
      this.listen(window, "load", task);
    }
  }

  whenReady(task: () => void) {
    if (document.readyState !== "loading") {
      task();
      return;
    }
    this.listen(document, "DOMContentLoaded", task);
  }

  dispose() {
    this.#controller.abort();
    this.#handlers.clear();
    this.plugins.clear();
    this.trackers = [];
    this.created = [];
  }
}
