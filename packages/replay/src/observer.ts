import type { Mirror } from "./mirror.js";
import type { Privacy } from "./privacy.js";
import type { IncrementalData } from "./protocol.js";

/** What each browser observer needs from the recorder. */
export interface Observer {
  mirror: Mirror;
  privacy: Privacy;
  emit: (data: IncrementalData) => void;
  /** Contain recorder failures so they never reach the page. */
  guard: <Args extends readonly unknown[]>(
    run: (...args: Args) => void
  ) => (...args: Args) => void;
  /** Add passive capture listeners and return their disposer. */
  listen: (
    target: EventTarget,
    types: readonly string[],
    handler: (event: Event) => void
  ) => () => void;
}

/** A disposer for an observer that was not started. */
export const noop = () => {
  // Nothing was installed.
};

export const createGuard =
  (onError?: (error: Error) => void): Observer["guard"] =>
  (run) =>
  (...args) => {
    try {
      run(...args);
    } catch (error) {
      onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };

const passive = { capture: true, passive: true };
export const listen: Observer["listen"] = (target, types, handler) => {
  for (const type of types) {
    target.addEventListener(type, handler, passive);
  }
  return () => {
    for (const type of types) {
      target.removeEventListener(type, handler, passive);
    }
  };
};
