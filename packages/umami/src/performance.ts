import { later } from "@ownside/core/client";
import type { LayoutShiftEntry } from "@ownside/core/vitals";

export interface Measurements {
  cls?: number;
  duration?: number;
  fcp?: number;
  inp?: number;
  lcp?: number;
  ttfb?: number;
}

const reportDelay = 10_000;
const paintName = "first-contentful-paint";

interface EventObserverInit extends PerformanceObserverInit {
  durationThreshold?: number;
}

const firstHidden = () => {
  if ("prerendering" in document && document.prerendering) {
    return Infinity;
  }
  const [navigation] = performance.getEntriesByType("navigation");
  const start =
    navigation && "activationStart" in navigation
      ? Number(navigation.activationStart)
      : 0;
  const hidden = performance
    .getEntriesByType("visibility-state")
    .find(({ name, startTime }) => name === "hidden" && startTime >= start);
  return (
    hidden?.startTime ?? (document.visibilityState === "hidden" ? 0 : Infinity)
  );
};

/** Add up layout shifts in windows of at most five seconds, one second apart. */
const shiftWindow = () => {
  let first = 0;
  let last = -Infinity;
  let total = 0;
  return ({ duration, startTime, value }: LayoutShiftEntry) => {
    const joins = startTime - last < 1000 && startTime - first < 5000;
    if (!joins) {
      first = startTime;
      total = 0;
    }
    last = startTime + duration;
    total += value;
    return total;
  };
};

const highDuration = (durations: Iterable<number>) => {
  const ordered = [...durations].toSorted((left, right) => right - left);
  const index = Math.floor(0.02 * Math.max(ordered.length, 10));
  return ordered[Math.min(index, ordered.length - 1)];
};

/**
 * Measure one visit at a time. Each visit is reported once: after ten seconds,
 * when the page is hidden or when the visitor navigates.
 */
export const measureVisits = (
  signal: AbortSignal,
  report: (measurements: Measurements) => void
) => {
  let values: Measurements = {};
  let activation = 0;
  let durations = new Map<number, number>();
  let hiddenAt = firstHidden();
  let addShift = shiftWindow();
  let isLoad = true;
  let reported = false;
  let startedAt = 0;
  let cancel: (() => void) | undefined;

  const loadTime = ({ startTime }: PerformanceEntry) =>
    isLoad && startTime < hiddenAt
      ? Math.max(startTime - activation, 0)
      : undefined;
  const readNavigation = (entry: PerformanceEntry | undefined) => {
    if (isLoad && entry instanceof PerformanceNavigationTiming) {
      activation =
        "activationStart" in entry ? Number(entry.activationStart) : 0;
      values.ttfb = Math.max(entry.responseStart - activation, 0);
    }
  };
  const readPaint = (entry: PerformanceEntry | undefined) => {
    const time = entry?.name === paintName ? loadTime(entry) : undefined;
    if (time !== undefined) {
      values.fcp = time;
    }
  };
  const readLargest = (entry: PerformanceEntry) => {
    const time = loadTime(entry);
    if (time !== undefined) {
      values.lcp = time;
    }
  };
  const readShift = (entry: PerformanceEntry) => {
    // SAFETY: This handler only receives entries of type layout-shift.
    const shift = entry as LayoutShiftEntry;
    if (!shift.hadRecentInput) {
      const total = addShift(shift);
      if (total > (values.cls ?? 0)) {
        values.cls = total;
      }
    }
  };
  const readEvent = (entry: PerformanceEntry) => {
    if (entry instanceof PerformanceEventTiming && entry.interactionId) {
      const { duration, interactionId } = entry;
      durations.set(
        interactionId,
        Math.max(duration, durations.get(interactionId) ?? 0)
      );
    }
  };
  const observe = (
    type: string,
    read: (entry: PerformanceEntry) => void,
    extra: EventObserverInit = {}
  ) => {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) {
      return;
    }
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        read(entry);
      }
    });
    const init: EventObserverInit = { ...extra, buffered: true, type };
    observer.observe(init);
    signal.addEventListener("abort", () => observer.disconnect());
    return () => {
      for (const entry of observer.takeRecords()) {
        read(entry);
      }
    };
  };

  observe("navigation", readNavigation);
  observe("paint", readPaint);
  observe("largest-contentful-paint", readLargest);
  const takeShifts = observe("layout-shift", readShift);
  const takeEvents = observe("event", readEvent, { durationThreshold: 40 });

  const finish = () => {
    if (reported || signal.aborted) {
      return;
    }
    if (isLoad && values.ttfb === undefined) {
      readNavigation(performance.getEntriesByType("navigation")[0]);
    }
    if (isLoad && values.fcp === undefined) {
      readPaint(performance.getEntriesByName(paintName)[0]);
    }
    takeEvents?.();
    const interaction = highDuration(durations.values());
    if (interaction !== undefined) {
      values.inp = interaction;
    }
    takeShifts?.();
    if (
      takeShifts &&
      values.cls === undefined &&
      performance.getEntriesByType("paint").length
    ) {
      values.cls = 0;
    }
    values.duration = Math.round(performance.now() - startedAt);
    reported = true;
    cancel?.();
    report(values);
  };
  const schedule = () => {
    cancel?.();
    cancel = later(signal, reportDelay, finish);
  };
  const hide = ({ timeStamp }: Event) => {
    if (document.visibilityState === "hidden") {
      if (hiddenAt === Infinity) {
        hiddenAt = timeStamp || performance.now();
      }
      finish();
    }
  };
  document.addEventListener("visibilitychange", hide, {
    capture: true,
    signal,
  });
  document.addEventListener("prerenderingchange", hide, {
    capture: true,
    signal,
  });
  window.addEventListener("pagehide", finish, { signal });
  schedule();

  return {
    /** Report the current visit and start one without load timings. */
    next() {
      finish();
      isLoad = false;
      values = {};
      startedAt = performance.now();
      addShift = shiftWindow();
      durations = new Map();
      reported = false;
      schedule();
    },
  };
};
