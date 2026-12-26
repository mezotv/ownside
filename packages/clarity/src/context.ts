import type { Baseline } from "./baseline.js";
import type { Clock } from "./clock.js";
import type { Entry } from "./codes.js";
import type { Scheduler } from "./scheduler.js";
import type { ClaritySettings } from "./settings.js";
import type { Tally } from "./tally.js";

export interface Failure {
  message: string;
  name: string;
  stack?: string | undefined;
}

/** What the recorders of one run share. A run ends when its signal aborts. */
export interface Context {
  readonly baseline: Baseline;
  readonly clock: Clock;
  /** Add an event to the next upload, and plan that upload unless told not to. */
  readonly emit: (entry: Entry, plan?: boolean) => void;
  /** Report an internal problem once. */
  readonly fault: (
    code: number,
    severity: 0 | 1,
    failure?: Partial<Failure>
  ) => void;
  /** Run a handler and account for the time it takes. */
  readonly measure: (task: () => void) => void;
  readonly scheduler: Scheduler;
  readonly settings: ClaritySettings;
  readonly signal: AbortSignal;
  readonly tally: Tally;
}

type Events = DocumentEventMap & WindowEventMap;

/** Listen until the run ends or the given signal aborts. */
export const listen = <Type extends keyof Events>(
  { measure, signal }: Pick<Context, "measure" | "signal">,
  target: EventTarget,
  type: Type,
  handler: (event: Events[Type]) => void,
  { capture = false, until = signal } = {}
) =>
  target.addEventListener(
    type,
    (event) =>
      measure(() => {
        // SAFETY: The browser dispatches the event class that belongs to this name.
        handler(event as Events[Type]);
      }),
    { capture, passive: true, signal: until }
  );

/** A timer that restarts on every call and stops with the run. */
export const createTimer = (signal: AbortSignal) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  signal.addEventListener("abort", clear, { once: true });
  return {
    clear,
    get pending() {
      return timer !== undefined;
    },
    set(delay: number, task: () => void) {
      clear();
      if (!signal.aborted) {
        timer = setTimeout(() => {
          timer = undefined;
          task();
        }, delay);
      }
    },
  };
};

export const isFailure = <Value>(error: Value): error is Value & Failure =>
  error instanceof Error || error instanceof DOMException;
