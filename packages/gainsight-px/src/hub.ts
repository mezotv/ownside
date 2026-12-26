import type { Value } from "@ownside/core/values";

export type Listener = (...values: Value[]) => void;
/** What pages may listen to with `aptrinsic("addListener", …)`. */
export const publicEvents = [
  "identify",
  "linkClick",
  "LINK_CLICK",
  "ENGAGEMENT_DRAWN",
  "engagementDrawn",
  "engagementView",
  "engagementClosed",
  "engagementCompleted",
  "engagementViewedStep",
  "engagementPostRender",
  "surveyResponded",
  "SURVEY_CLOSED",
  "surveyClosed",
  "kcSearch",
  "articleView",
  "kcOpened",
  "kcClosed",
  "engagementLinkClick",
  "engagementResize",
  "customButtonClick",
  "CUSTOM_BUTTON_CLICK",
  "kcTriggered",
] as const;
export type PxEvent = (typeof publicEvents)[number];
const isPublic = (name: string): name is PxEvent =>
  publicEvents.some((item) => item === name);
/** Events that `aptrinsic("set", "eventListener", …)` accepts. */
const settable = new Set([
  "ENGAGEMENT_DRAWN",
  "SURVEY_CLOSED",
  "engagementDrawn",
  "surveyClosed",
]);

/** Tells the page and the parts of PX what happened. */
export class Hub {
  readonly #internal = new Map<string, Set<Listener>>();
  readonly #external = new Map<string, Set<Listener>>();
  readonly #single = new Map<string, Listener>();
  readonly #signal: AbortSignal;
  constructor(signal: AbortSignal) {
    this.#signal = signal;
  }
  on(name: string, listener: Listener) {
    const listeners = this.#internal.get(name) ?? new Set();
    this.#internal.set(name, listeners.add(listener));
    return () => {
      listeners.delete(listener);
    };
  }
  once(name: string, listener: Listener) {
    const stop = this.on(name, (...values) => {
      stop();
      listener(...values);
    });
    return stop;
  }
  /** Add a listener of the page. It runs after the current work. */
  listen(name: string, listener: Listener) {
    if (isPublic(name)) {
      const listeners = this.#external.get(name) ?? new Set();
      this.#external.set(name, listeners.add(listener));
    }
  }
  /** Set the one listener that `set("eventListener")` allows for an event. */
  replace(name: string, listener: Listener) {
    if (settable.has(name)) {
      this.#single.set(name, listener);
    }
  }
  emit(name: string, ...values: Value[]) {
    for (const listener of this.#internal.get(name) ?? []) {
      listener(...values);
    }
    for (const listener of this.#external.get(name) ?? []) {
      setTimeout(() => {
        if (!this.#signal.aborted) {
          listener(...values);
        }
      }, 0);
    }
  }
  /** Call the listener of `set("eventListener")` directly. */
  notify(name: string, ...values: Value[]) {
    this.#single.get(name)?.(...values);
  }
}
