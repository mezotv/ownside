import { restoredVisit } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import { activationStart } from "./vitals-entries.js";
import type {
  InteractionPaintEntry,
  LargestPaintEntry,
} from "./vitals-entries.js";

export const trackLcp = (context: Context): Tracker => {
  const { attribution, schedule, signal, visibility } = context;
  const hook = attribution?.createLcp();
  const soft = context.soft.has("LCP");
  let done = false;
  const gauge = context.gauge("LCP", hook?.attribute);
  const paint = (entry: LargestPaintEntry, value: number, time: number) => {
    if (time < visibility.firstHidden) {
      hook?.onPaint(entry);
      gauge.set(Math.max(value, 0), [entry]);
      gauge.report();
    }
  };
  const interactionPaint = (entry: InteractionPaintEntry) => {
    const { navigationId, navigationInteractionId } = gauge.visit;
    const largest = entry.largestContentfulPaint;
    if (
      largest &&
      navigationId &&
      entry.interactionId === navigationInteractionId
    ) {
      const { renderTime } = largest;
      paint(largest, renderTime - entry.startTime, renderTime);
    }
  };
  const finish = () => {
    if (!done) {
      done = true;
      gauge.report(true);
    }
  };
  const onInput = ({ isTrusted }: Event) => {
    if (isTrusted && !done) {
      const { visit } = gauge;
      schedule.idle(() => {
        // A soft navigation can replace the visit before the browser is idle.
        if (visit === gauge.visit) {
          finish();
        }
      });
    }
  };
  for (const type of ["keydown", "click"]) {
    globalThis.addEventListener(type, onInput, { capture: true, signal });
  }
  return {
    entry(entry) {
      if (entry.entryType === "largest-contentful-paint") {
        if (!(done || gauge.visit.entry)) {
          paint(entry, entry.startTime - activationStart(), entry.startTime);
        }
      } else if (entry.entryType === "interaction-contentful-paint" && soft) {
        interactionPaint(entry);
      }
    },
    finalize: finish,
    navigate(visit) {
      finish();
      done = false;
      visibility.clear();
      gauge.begin(visit);
      const largest = visit.entry?.getLargestInteractionContentfulPaint?.();
      if (largest) {
        interactionPaint(largest);
      }
    },
    restore(time) {
      done = true;
      gauge.begin(restoredVisit(gauge.visit, time));
      schedule.painted(() => {
        gauge.set(performance.now() - time);
        gauge.report(true);
      });
    },
  };
};
