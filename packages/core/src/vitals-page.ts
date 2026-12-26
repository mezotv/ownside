import { activationStart, navigationEntry } from "./vitals-entries.js";
import type { VitalsDocument } from "./vitals-entries.js";
import type { VitalNavigationType, Visit } from "./vitals-metrics.js";

const page = (): VitalsDocument => document;

const loadType = (): VitalNavigationType => {
  const entry = navigationEntry();
  if (!entry) {
    return "navigate";
  }
  if (page().prerendering || activationStart() > 0) {
    return "prerender";
  }
  if (page().wasDiscarded) {
    return "restore";
  }
  return entry.type === "back_forward" ? "back-forward" : entry.type;
};

/** Describe the document load. */
export const documentVisit = (): Visit => {
  const entry = navigationEntry();
  return {
    navigationId: entry?.navigationId ?? 0,
    navigationInteractionId: undefined,
    navigationStartTime: 0,
    navigationType: loadType(),
    navigationURL: entry?.name,
  };
};

/** Run work once the page is activated. A prerendered page has no visitor yet. */
export const whenActivated = (task: () => void, signal: AbortSignal) => {
  if (page().prerendering) {
    document.addEventListener("prerenderingchange", task, {
      once: true,
      signal,
    });
  } else {
    task();
  }
};

const timeout = (run: () => void) => {
  const timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
};
const idle = (run: () => void) => {
  if (!("requestIdleCallback" in globalThis)) {
    return timeout(run);
  }
  const handle = requestIdleCallback(run, { timeout: 1000 });
  return () => cancelIdleCallback(handle);
};

/** Schedule work that stops with the client. */
export const createSchedule = (signal: AbortSignal) => {
  const waiting = new Map<() => void, () => void>();
  const whenIdle = new Set<() => void>();
  const later = (task: () => void, book: (run: () => void) => () => void) => {
    if (waiting.has(task) || signal.aborted) {
      return;
    }
    const cancel = book(() => {
      waiting.delete(task);
      whenIdle.delete(task);
      task();
    });
    waiting.set(task, cancel);
  };
  signal.addEventListener("abort", () => {
    for (const cancel of waiting.values()) {
      cancel();
    }
    waiting.clear();
  });
  return {
    /** Run when the browser is idle, or right away if the page is already hidden. */
    idle(task: () => void) {
      if (document.visibilityState === "hidden") {
        task();
      } else {
        whenIdle.add(task);
        later(task, idle);
      }
    },
    /** Run after the browser presents the next frame. */
    painted(task: () => void) {
      let frame = 0;
      later(task, (run) => {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(run);
        });
        return () => cancelAnimationFrame(frame);
      });
    },
    /** Run waiting idle work now, before the page can be discarded. */
    settle() {
      for (const task of whenIdle) {
        const cancel = waiting.get(task);
        whenIdle.delete(task);
        if (cancel) {
          cancel();
          waiting.delete(task);
          task();
        }
      }
    },
    /** Run after the current task. */
    soon(task: () => void) {
      later(task, timeout);
    },
  };
};
export type Schedule = ReturnType<typeof createSchedule>;

const hiddenSince = (start: number) => {
  const entry = performance
    .getEntriesByType("visibility-state")
    .find(({ name, startTime }) => name === "hidden" && startTime >= start);
  return entry?.startTime;
};
const hiddenNow = () =>
  document.visibilityState === "hidden" && !page().prerendering ? 0 : Infinity;

/** The first time the page was hidden. A paint after that says nothing about loading speed. */
export class Visibility {
  #firstHidden = hiddenSince(activationStart()) ?? hiddenNow();
  get firstHidden() {
    return this.#firstHidden;
  }
  hide(time: number) {
    this.#firstHidden = Math.min(this.#firstHidden, time);
  }
  /** A soft navigation is always foreground work. */
  clear() {
    this.#firstHidden = Infinity;
  }
  refresh() {
    this.#firstHidden = hiddenNow();
  }
}
