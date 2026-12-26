import { later } from "@ownside/core/client";

import type { RecordedEvent } from "./encoder.js";
import { guarded } from "./items.js";
import { evaluate } from "./matching.js";
import type { CompoundState } from "./matching.js";
import { operators } from "./operators.js";
import { readDuration } from "./triggers.js";
import type { Predicate } from "./triggers.js";

interface Hook {
  key: string;
  predicate: Predicate;
  run: () => void;
}
const waitingOperators = new Set(["gt", "gte"]);

/** Wait for the events, clicks and times on a page that start a guide. */
export const createGuideTriggers = (signal: AbortSignal) => {
  let hooks = new Set<Hook>();
  const clicks = new Map<string, number>();
  const timers = new Map<string, () => void>();
  let navigation: { event: RecordedEvent; time: number } | undefined;

  const cancelTimers = () => {
    for (const cancel of timers.values()) {
      cancel();
    }
    timers.clear();
  };
  const state: CompoundState = {
    clicks: (key) => clicks.get(key) ?? 0,
    hasTimer: (key) => timers.has(key),
    setClicks: (key, count) => clicks.set(key, count),
  };
  /** Compare the time on this page, and wait when it can still become long enough. */
  const startTimer = ({ key, predicate, run }: Hook) => {
    const param = predicate.compoundTrigger?.params.find(
      ({ name }) => name === "time"
    );
    const operator = param?.operator.toLowerCase() ?? "";
    const test = operators.get(operator);
    const wanted = readDuration(param?.strings[0]);
    if (!test || wanted === undefined) {
      return;
    }
    const elapsed = navigation ? performance.now() - navigation.time : 0;
    if (test(elapsed, String(wanted))) {
      run();
    } else if (
      waitingOperators.has(operator) ||
      (operator === "eq" && elapsed < wanted)
    ) {
      const finish = () => {
        run();
        timers.delete(key);
      };
      timers.set(key, later(signal, wanted - elapsed, finish));
    }
  };
  const test = (hook: Hook, event: RecordedEvent) => {
    guarded(() => {
      const outcome = evaluate(event, hook.predicate, hook.key, state);
      if (outcome === "match") {
        hook.run();
      } else if (outcome === "timer") {
        startTimer(hook);
      }
    });
  };
  const testAll = (event: RecordedEvent) => {
    for (const hook of hooks) {
      test(hook, event);
    }
  };
  return {
    /** Returns a function that removes the hook and forgets its progress. */
    add(
      key: string,
      predicate: Predicate,
      run: () => void,
      testsCurrentPage: boolean
    ) {
      const hook = { key, predicate, run };
      hooks.add(hook);
      if (testsCurrentPage && navigation) {
        later(signal, 0, () => {
          if (navigation && hooks.has(hook)) {
            test(hook, navigation.event);
          }
        });
      }
      return () => {
        hooks.delete(hook);
        clicks.delete(key);
        timers.get(key)?.();
        timers.delete(key);
      };
    },
    observe(event: RecordedEvent) {
      switch (event.type) {
        case "browser.NavigationEvent": {
          cancelTimers();
          navigation = { event, time: performance.now() };
          testAll(event);
          break;
        }
        case "browser.MouseEvent": {
          if (event.data.eventType === "CLICK") {
            testAll(event);
          }
          break;
        }
        case "CustomEvent":
        case "Identify": {
          testAll(event);
          break;
        }
        default: {
          break;
        }
      }
    },
    reset() {
      hooks = new Set();
      cancelTimers();
      clicks.clear();
      navigation = undefined;
    },
  };
};
export type GuideTriggers = ReturnType<typeof createGuideTriggers>;
