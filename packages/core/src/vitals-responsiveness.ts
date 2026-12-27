import { restoredVisit, supports } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import type { EventEntry } from "./vitals-entries.js";
import {
  createInteractionCounter,
  InteractionLog,
} from "./vitals-interactions.js";
import type { Visit } from "./vitals-metrics.js";

export const trackInp = (context: Context): Tracker => {
  const { attribution, schedule } = context;
  const hook = attribution?.createInp();
  const counter = createInteractionCounter();
  const log = new InteractionLog(counter);
  const gauge = context.gauge("INP", hook?.attribute);
  if (context.since > 0) {
    log.reset();
  }
  // Selectors and sorting can wait until the interaction has been presented.
  let waiting: (EventEntry | Visit)[] = [];
  const update = () => {
    const { navigationType } = gauge.visit;
    const candidate = log.estimate(
      navigationType !== "soft-navigation" &&
        navigationType !== "back-forward-cache"
    );
    if (candidate && candidate.latency !== gauge.value) {
      gauge.set(candidate.latency, candidate.entries);
      gauge.report();
    }
  };
  const begin = (visit: Visit) => {
    log.reset();
    hook?.onReset();
    gauge.begin(visit);
  };
  const drain = () => {
    const batch = waiting;
    waiting = [];
    for (const item of batch) {
      if ("entryType" in item) {
        hook?.onEntry(item);
        log.add(item);
      } else {
        update();
        gauge.report(true);
        begin(item);
      }
    }
    update();
    hook?.onPrune(log.ids());
  };
  if (!counter.native && supports("event")) {
    const estimator = new PerformanceObserver((list) => {
      // SAFETY: This observer only receives entries of the "event" type.
      for (const entry of list.getEntries() as EventEntry[]) {
        if (entry.startTime >= context.since) {
          counter.observe(entry);
        }
      }
    });
    // SAFETY: The DOM library omits the durationThreshold option for event entries.
    const init = {
      buffered: true,
      durationThreshold: 0,
      type: "event",
    } as PerformanceObserverInit;
    estimator.observe(init);
    context.signal.addEventListener("abort", () => estimator.disconnect());
  }
  return {
    entry(entry) {
      if (entry.entryType === "event" || entry.entryType === "first-input") {
        waiting.push(entry);
      } else if (entry.entryType === "long-animation-frame") {
        hook?.onLongFrame(entry);
      }
    },
    finalize() {
      drain();
      gauge.report(true);
    },
    navigate(visit) {
      waiting.push(visit);
    },
    restore(time) {
      drain();
      begin(restoredVisit(gauge.visit, time));
    },
    settle() {
      if (waiting.length) {
        schedule.idle(drain);
      }
    },
  };
};
