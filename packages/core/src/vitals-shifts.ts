import { restoredVisit } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import type { LayoutShiftEntry } from "./vitals-entries.js";
import type { Visit } from "./vitals-metrics.js";

export const trackCls = (context: Context) => {
  const { attribution, schedule } = context;
  const hook = attribution?.createCls();
  let painted = false;
  let burst: LayoutShiftEntry[] = [];
  let score = 0;
  const gauge = context.gauge("CLS", hook?.attribute, 0);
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
    hook?.onEntry(entry);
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
