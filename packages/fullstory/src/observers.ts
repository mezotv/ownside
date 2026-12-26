import { isCallable } from "@ownside/core/callable";

import type { Disconnect, ObserveOptions, Observation } from "./api-types.js";

const types = new Set([
  "internal/bundle",
  "internal/error",
  "internal/fs-init",
  "internal/user",
  "shutdown",
  "start",
]);

interface Observer {
  callback: (observation: Observation) => void;
  called: boolean;
  type: string;
}

/** Tell the page about its recording, but never in the middle of a command. */
export class Observers {
  readonly #observers = new Set<Observer>();

  add({ callback, type = "" }: ObserveOptions): Disconnect | undefined {
    if (!types.has(type) || !callback || !isCallable(callback)) {
      return undefined;
    }
    const observer = { callback, called: false, type };
    this.#observers.add(observer);
    return {
      disconnect: () => {
        this.#observers.delete(observer);
      },
    };
  }

  /** With `once`, only those are called that were not called before. */
  notify(type: string, observation: Observation, once = false) {
    if (![...this.#observers].some((observer) => observer.type === type)) {
      return;
    }
    queueMicrotask(() => {
      const waiting = [...this.#observers].filter(
        (observer) => observer.type === type && !(once && observer.called)
      );
      for (const observer of waiting) {
        observer.called = true;
        try {
          observer.callback(observation);
        } catch {
          // The failure of one callback must not affect the others.
        }
      }
    });
  }

  clear() {
    this.#observers.clear();
  }
}
