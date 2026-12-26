import { Dimension, Fault, Kind, Metric } from "./codes.js";
import { listen } from "./context.js";
import type { Context } from "./context.js";
import { connectionType } from "./profile.js";

const types = [
  "navigation",
  "resource",
  "longtask",
  "first-input",
  "layout-shift",
  "largest-contentful-paint",
  "event",
];
const slowInteraction = 40;
const logSize = 10;

interface Shift extends PerformanceEntry {
  hadRecentInput: boolean;
  value: number;
}

/** Keep the ten slowest interactions and estimate the 98th percentile. */
const createInteractions = (base: number) => {
  const longest: { id: number; latency: number }[] = [];
  let [low, high] = [Infinity, 0];
  const count = () =>
    performance.interactionCount || (high ? (high - low) / 7 + 1 : 0);
  return {
    add({ duration, interactionId: id }: PerformanceEventTiming) {
      if (!id || duration < slowInteraction) {
        return;
      }
      low = Math.min(low, id);
      high = Math.max(high, id);
      const known = longest.find((entry) => entry.id === id);
      if (known) {
        known.latency = Math.max(known.latency, duration);
      } else if (
        longest.length < logSize ||
        duration > (longest.at(-1)?.latency ?? 0)
      ) {
        longest.push({ id, latency: duration });
      }
      longest.sort((left, right) => right.latency - left.latency);
      longest.length = Math.min(longest.length, logSize);
    },
    estimate() {
      const index = Math.min(
        longest.length - 1,
        Math.floor((count() - base) / 50)
      );
      return longest[index]?.latency ?? -1;
    },
  };
};

const hostOf = (address: string) => {
  try {
    return new URL(address, document.baseURI).host;
  } catch {
    return "";
  }
};

/** Report page load timing, responsiveness and the hosts that the page contacts. */
export const recordPerformance = (context: Context, isFirstRun: boolean) => {
  const { clock, emit, fault, measure, settings, signal, tally } = context;
  const interactions = createInteractions(
    isFirstRun ? 0 : (performance.interactionCount ?? 0)
  );

  const reportLoad = (entry: PerformanceNavigationTiming) => {
    const times = [
      entry.fetchStart,
      entry.connectStart,
      entry.connectEnd,
      entry.requestStart,
      entry.responseStart,
      entry.responseEnd,
      entry.domInteractive,
      entry.domComplete,
      entry.loadEventStart,
      entry.loadEventEnd,
      entry.redirectCount,
    ];
    emit([
      clock(),
      Kind.Navigation,
      ...times.map(Math.round),
      entry.transferSize || 0,
      entry.type,
      entry.nextHopProtocol,
      entry.encodedBodySize || 0,
      entry.decodedBodySize || 0,
    ]);
  };
  const handle = (entry: PerformanceEntry, visible: boolean) => {
    switch (entry.entryType) {
      case "navigation": {
        // SAFETY: The browser creates this class for navigation entries.
        reportLoad(entry as PerformanceNavigationTiming);
        break;
      }
      case "resource": {
        tally.label(Dimension.Network, hostOf(entry.name));
        if (
          entry.name === settings.upload ||
          entry.name === settings.fallback
        ) {
          tally.max(Metric.Connection, entry.duration);
        }
        break;
      }
      case "longtask": {
        tally.count(Metric.LongTasks);
        break;
      }
      case "first-input": {
        if (visible) {
          // SAFETY: The browser creates this class for first-input entries.
          const timing = entry as PerformanceEventTiming;
          const { processingStart, startTime } = timing;
          tally.max(Metric.InputDelay, processingStart - startTime);
        }
        break;
      }
      case "event": {
        if (visible) {
          // SAFETY: The browser creates this class for event entries.
          interactions.add(entry as PerformanceEventTiming);
          tally.label(Dimension.Interaction, String(interactions.estimate()));
        }
        break;
      }
      case "layout-shift": {
        // SAFETY: Layout shift entries carry these fields.
        const { hadRecentInput, value } = entry as Shift;
        if (visible && !hadRecentInput) {
          tally.add(Metric.LayoutShift, 1000 * value);
        }
        break;
      }
      case "largest-contentful-paint": {
        if (visible) {
          tally.max(Metric.LargestPaint, entry.startTime);
        }
        break;
      }
      default:
    }
  };
  const observe = () => {
    const observer = new PerformanceObserver((list) =>
      measure(() => {
        const visible = document.visibilityState === "visible";
        for (const entry of list.getEntries()) {
          handle(entry, visible);
        }
      })
    );
    signal.addEventListener("abort", () => observer.disconnect());
    for (const type of types) {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
        if (type === "layout-shift") {
          tally.add(Metric.LayoutShift, 0);
        }
        observer.observe({ buffered: true, type });
      }
    }
  };
  tally.label(Dimension.ConnectionType, connectionType());
  if (!("PerformanceObserver" in window)) {
    fault(Fault.Performance, 0);
  } else if (document.readyState === "complete") {
    observe();
  } else {
    listen(context, window, "load", () => {
      setTimeout(() => {
        if (!signal.aborted) {
          measure(observe);
        }
      }, 0);
    });
  }
};
