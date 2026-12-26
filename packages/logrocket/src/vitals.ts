import { later } from "@ownside/core/client";

import { itemsOf, stringOf } from "./items.js";
import type { Item, Items } from "./items.js";
import { nested } from "./nested.js";
import type { Settings } from "./options.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";
import {
  createSoftNavigations,
  isSameShiftSession,
} from "./soft-navigations.js";

const mostShifts = 25;

interface ShiftEntry extends PerformanceEntry {
  hadRecentInput: boolean;
  value: number;
}
interface PaintEntry extends PerformanceEntry {
  loadTime: number;
  renderTime: number;
}
interface VitalsOptions {
  currentUrl: () => string | undefined;
  isNewTab: () => boolean;
  loadTime: number;
  session: Session;
  settings: Settings;
  signal: AbortSignal;
  sink: Sink;
}

const navigationEntry = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming ? entry : undefined;
};
/** Observe one type of entries. Browsers without it throw. */
const observe = (
  type: string,
  signal: AbortSignal,
  handle: (entries: PerformanceEntryList, stop: () => void) => void
) => {
  if (!globalThis.PerformanceObserver?.supportedEntryTypes.includes(type)) {
    return;
  }
  const observer = new PerformanceObserver((list) =>
    handle(list.getEntries(), () => observer.disconnect())
  );
  observer.observe({ buffered: true, type });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};

/** Report how fast the page loaded, how it moved and how soon it answered. */
export const createVitals = ({
  currentUrl,
  isNewTab,
  loadTime,
  session,
  settings,
  signal,
  sink,
}: VitalsOptions) => {
  const { info } = session;
  let firstHidden =
    document.visibilityState === "hidden" ? 0 : Number.POSITIVE_INFINITY;
  let largestPaint = 0;
  let pageID: string | undefined;
  let initialUrl = "";
  let score = 0;
  let shifts: number[] = [];
  let measurements: Items[] = [];
  let measuring: AbortController | undefined;

  const add = (
    metricType: string,
    values: Item[],
    extra: Items,
    time?: number
  ) =>
    sink.add(
      "metrics.Metric",
      () => ({ extra, measurements: values, metricType }),
      { time }
    );
  const soft = createSoftNavigations(
    sink,
    (type, value, timestamp, url) =>
      add(type, [{ timestamp, value }], url ? { url } : {}, timestamp),
    signal
  );
  const sendShifts = () => {
    if (measurements.length > 0 && pageID !== undefined) {
      const batch = measurements;
      measurements = [];
      add("cumulativeLayoutShift", batch, { pageID, url: initialUrl });
    }
  };
  const noteShift = ({ hadRecentInput, startTime, value }: ShiftEntry) => {
    if (hadRecentInput) {
      return;
    }
    if (isSameShiftSession(shifts[0], shifts.at(-1), startTime)) {
      score += value;
      shifts.push(startTime);
    } else {
      sendShifts();
      score = value;
      shifts = [startTime];
    }
    measurements.push({
      timestamp: Date.now(),
      value: Number(score.toFixed(3)),
    });
    if (measurements.length > 100) {
      measurements = measurements.slice(-1);
    } else if (measurements.length >= mostShifts) {
      sendShifts();
    }
  };
  observe("layout-shift", signal, (entries) => {
    if (Date.now() - loadTime <= settings.clsTrackingTimeout) {
      // SAFETY: The observer asks for layout shifts only.
      for (const entry of entries as ShiftEntry[]) {
        noteShift(entry);
      }
    }
  });
  document.addEventListener(
    "visibilitychange",
    ({ timeStamp }) => {
      firstHidden = Math.min(firstHidden, timeStamp);
      if (document.visibilityState === "hidden") {
        sendShifts();
      }
    },
    { signal }
  );
  soft.observe();

  const readLoad = () => {
    const entry = navigationEntry();
    return {
      metrics: {
        initialPageLoadTime: Math.max(0, entry?.domComplete ?? 0),
        largestContentfulPaintTime: largestPaint || null,
        timeToFirstByte: Math.max(
          0,
          entry ? entry.responseStart - entry.requestStart : 0
        ),
      },
      url: entry && sink.sanitizeUrl(entry.name),
    };
  };
  const sendLoad = () => {
    const timestamp = Date.now();
    const { metrics, url } = readLoad();
    const { initialPageLoadTime, largestContentfulPaintTime, timeToFirstByte } =
      metrics;
    const values: [string, number | null][] = [
      ["initialPageLoadTime", initialPageLoadTime],
      ["timeToFirstByte", timeToFirstByte],
      ["largestContentfulPaintTime", largestContentfulPaintTime],
    ];
    for (const [type, value] of values) {
      if (value) {
        add(type, [{ timestamp, value }], url ? { url } : {});
      }
    }
  };
  const measureLoad = () => {
    // Browsers deliver the earlier entries again, so each session reports them.
    measuring?.abort();
    measuring = nested(signal);
    observe("largest-contentful-paint", measuring.signal, (entries) => {
      // SAFETY: The observer asks for the largest paints only.
      const latest = (entries as PaintEntry[]).at(-1);
      const time = latest?.renderTime || latest?.loadTime;
      if (time !== undefined && time < firstHidden) {
        largestPaint = time;
      }
    });
    const isFirstPage = isNewTab() && info.threadID === 0;
    later(signal, settings.lcpCaptureInterval, () => {
      if (isFirstPage) {
        sink.add("InitialPageLoadMetrics", () => readLoad().metrics);
      }
      sendLoad();
    });
    observe("first-input", measuring.signal, (entries, stop) => {
      for (const entry of entries) {
        if (
          !(entry instanceof PerformanceEventTiming) ||
          entry.startTime >= firstHidden
        ) {
          continue;
        }
        const duration = Math.max(0, entry.processingStart - entry.startTime);
        sink.add("performance.FirstInputDelay", () => ({ duration }));
        const url = sink.sanitizeUrl(currentUrl());
        add(
          "firstInputDelay",
          [{ timestamp: Date.now(), value: duration }],
          url ? { url } : {}
        );
        stop();
      }
    });
  };

  return {
    flushSoft: soft.flush,
    navigationStart: () => performance.timeOrigin,
    recordNavigation: soft.recordNavigation,
    /** Report the last layout shift of the page before this one. */
    restore(stored: Item) {
      const { cm, p: page, u: url } = itemsOf(stored);
      if (cm && stringOf(page) && stringOf(url)) {
        add("cumulativeLayoutShift", [cm], { pageID: page, url });
      }
    },
    /** Begin to report for the current session. */
    start() {
      pageID = `${info.recordingID}:${info.sessionID}:${info.tabID}:${info.threadID}`;
      initialUrl = sink.sanitizeUrl(location.href);
      sendShifts();
      const end = navigationEntry()?.loadEventEnd ?? 0;
      if (document.readyState !== "complete" || end === 0) {
        window.addEventListener("load", () => later(signal, 0, measureLoad), {
          once: true,
          signal,
        });
      } else if (performance.now() - end < settings.pageLoadStatsCutoff) {
        measureLoad();
      }
    },
    store: () => {
      const latest = measurements.at(-1);
      return latest
        ? { cm: latest, p: pageID ?? "", u: initialUrl }
        : undefined;
    },
  };
};
export type Vitals = ReturnType<typeof createVitals>;
