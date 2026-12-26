import { restoredVisit } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import { loadStateAt } from "./vitals-entries.js";
import type { LayoutShiftEntry, LayoutShiftSource } from "./vitals-entries.js";
import type { ClsAttribution, Visit } from "./vitals-metrics.js";

const shiftSource = (sources: readonly LayoutShiftSource[] = []) =>
  sources.find(({ node }) => node?.nodeType === Node.ELEMENT_NODE) ??
  sources[0];

export const trackCls = (context: Context) => {
  const { describe, schedule } = context;
  // Nodes can leave the page before the report, so describe them on arrival.
  const targets = new WeakMap<LayoutShiftEntry, string>();
  let painted = false;
  let burst: LayoutShiftEntry[] = [];
  let score = 0;
  const gauge = context.gauge(
    "CLS",
    (_, entries): ClsAttribution => {
      const [first, ...rest] = entries;
      if (!first) {
        return {};
      }
      let largest = first;
      for (const entry of rest) {
        if (entry.value >= largest.value) {
          largest = entry;
        }
      }
      const source = shiftSource(largest.sources);
      return source
        ? {
            largestShiftEntry: largest,
            largestShiftSource: source,
            largestShiftTarget: targets.get(largest),
            largestShiftTime: largest.startTime,
            largestShiftValue: largest.value,
            loadState: loadStateAt(largest.startTime),
          }
        : {};
    },
    0
  );
  const update = (final = false) => {
    // A page that never painted has no meaningful layout stability.
    if (painted) {
      gauge.report(final);
    }
  };
  const begin = (visit: Visit) => {
    burst = [];
    score = 0;
    gauge.begin(visit, 0);
  };
  const add = (entry: LayoutShiftEntry) => {
    if (entry.hadRecentInput) {
      return;
    }
    const first = burst[0]?.startTime ?? -Infinity;
    const last = burst.at(-1)?.startTime ?? -Infinity;
    // A session window closes after a one-second gap or five seconds in total.
    if (entry.startTime - last < 1000 && entry.startTime - first < 5000) {
      burst = [...burst, entry];
      score += entry.value;
    } else {
      burst = [entry];
      score = entry.value;
    }
    const node = shiftSource(entry.sources)?.node;
    if (node) {
      targets.set(entry, describe(node));
    }
    if (score > (gauge.value ?? 0)) {
      gauge.set(score, burst);
    }
  };
  const tracker: Tracker = {
    entry(entry) {
      if (entry.entryType === "layout-shift") {
        add(entry);
      }
    },
    finalize: () => update(true),
    navigate(visit) {
      update(true);
      begin(visit);
    },
    restore(time) {
      begin(restoredVisit(gauge.visit, time));
      schedule.painted(update);
    },
    settle: update,
  };
  return {
    onPaint() {
      if (!painted) {
        painted = true;
        schedule.soon(update);
      }
    },
    tracker,
  };
};
