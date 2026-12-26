import {
  softVisit,
  supports,
  supportsSoftNavigations,
} from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import { describeNode } from "./vitals-entries.js";
import type { VitalEntry } from "./vitals-entries.js";
import { trackLcp } from "./vitals-largest.js";
import { trackFcp, trackTtfb } from "./vitals-load.js";
import { Gauge } from "./vitals-metrics.js";
import type { GaugeOptions, Metric, MetricName } from "./vitals-metrics.js";
import {
  createSchedule,
  documentVisit,
  Visibility,
  whenActivated,
} from "./vitals-page.js";
import { trackInp } from "./vitals-responsiveness.js";
import { trackCls } from "./vitals-shifts.js";

export { supportsSoftNavigations } from "./vitals-context.js";
export type {
  AnimationFrameEntry,
  EventEntry,
  LargestPaintEntry,
  LayoutShiftEntry,
  LayoutShiftSource,
  LoadState,
  NavigationEntry,
  SoftNavigationEntry,
} from "./vitals-entries.js";
export { describeNode } from "./vitals-entries.js";
export type {
  ClsAttribution,
  FcpAttribution,
  InpAttribution,
  LcpAttribution,
  Metric,
  MetricName,
  MetricOf,
  MetricRating,
  TtfbAttribution,
  VitalNavigationType,
} from "./vitals-metrics.js";
export { rateVital, vitalThresholds } from "./vitals-metrics.js";

type Selection = boolean | readonly MetricName[];

export interface VitalsOptions {
  /** The shortest event to observe for INP, in milliseconds. Defaults to 40. */
  durationThreshold?: number;
  /** Override the selector stored for an element. Return undefined to keep the default. */
  generateTarget?: (node: Node) => string | undefined;
  /** The first part of every metric ID. Defaults to `v6`. */
  idPrefix?: string;
  /** Keep the event entries behind each INP frame. They hold references to DOM nodes. */
  includeProcessedEvents?: boolean;
  /** Metrics to measure. Defaults to all five. */
  metrics?: readonly MetricName[];
  /** Report interim LCP, CLS and INP values instead of only final ones. */
  reportAllChanges?: Selection;
  /** Start a new visit at each soft navigation, in browsers that detect them. */
  softNavigations?: Selection;
}

export interface VitalsClient {
  /** Report the final values so far, as if the page were hidden. */
  finalize: () => void;
  /** Stop observing. Pending values are discarded. */
  dispose: () => void;
}

const allMetrics: readonly MetricName[] = ["CLS", "FCP", "INP", "LCP", "TTFB"];
const resourceLimit = 50;

const select = (selection: Selection | undefined): readonly MetricName[] => {
  if (Array.isArray(selection)) {
    return selection;
  }
  return selection ? allMetrics : [];
};

// A metric needs all of its required types. Optional types add attribution or soft navigations.
const required: Record<MetricName, readonly string[]> = {
  CLS: ["layout-shift", "paint"],
  FCP: ["paint"],
  INP: ["event"],
  LCP: ["largest-contentful-paint"],
  TTFB: [],
};

const createTrackers = (context: Context, metrics: ReadonlySet<MetricName>) => {
  const wants = (name: MetricName) =>
    metrics.has(name) && required[name].every((type) => supports(type));
  // The order matters on page hide: INP, then CLS, then LCP.
  const trackers = new Map<MetricName, Tracker>();
  const cls = wants("CLS") ? trackCls(context) : undefined;
  if (wants("INP") && "interactionId" in PerformanceEventTiming.prototype) {
    trackers.set("INP", trackInp(context));
  }
  if (cls) {
    trackers.set("CLS", cls.tracker);
  }
  if (wants("LCP")) {
    trackers.set("LCP", trackLcp(context));
  }
  if (cls || wants("FCP")) {
    // CLS waits for the first paint, even when FCP itself was not requested.
    trackers.set(
      "FCP",
      trackFcp(context, metrics.has("FCP"), () => cls?.onPaint())
    );
  }
  if (metrics.has("TTFB")) {
    trackers.set("TTFB", trackTtfb(context));
  }
  return trackers;
};

const entryTypes = (
  trackers: ReadonlyMap<MetricName, Tracker>,
  soft: ReadonlySet<MetricName>
) => {
  const types = new Set(
    [...trackers.keys()].flatMap((name) => [...required[name]])
  );
  if (trackers.has("INP")) {
    types.add("first-input").add("long-animation-frame");
  }
  if (trackers.has("LCP")) {
    types.add("resource");
    if (soft.has("LCP")) {
      types.add("interaction-contentful-paint");
    }
  }
  if ([...trackers.keys()].some((name) => soft.has(name))) {
    types.add("soft-navigation");
  }
  return [...types].filter((type) => supports(type));
};

interface EventObserverInit extends PerformanceObserverInit {
  durationThreshold?: number;
}

/** Observe the page and pass every entry to the trackers. */
const connect = (
  trackers: ReadonlyMap<MetricName, Tracker>,
  resources: PerformanceResourceTiming[],
  { schedule, signal, soft, visibility }: Context,
  durationThreshold: number
) => {
  const each = (run: (tracker: Tracker, name: MetricName) => void) => {
    for (const [name, tracker] of trackers) {
      run(tracker, name);
    }
  };
  const route = (entry: VitalEntry | PerformanceResourceTiming) => {
    if (entry instanceof PerformanceResourceTiming) {
      resources.push(entry);
      if (resources.length > resourceLimit) {
        resources.shift();
      }
    } else if (entry.entryType === "soft-navigation") {
      const visit = softVisit(entry);
      each((tracker, name) => {
        if (soft.has(name)) {
          tracker.navigate?.(visit);
        }
      });
    } else {
      each((tracker) => tracker.entry?.(entry));
    }
  };
  const deliver = (list: PerformanceEntryList) => {
    // One observer covers several types, so restore the order in which they ended.
    const ordered = list.toSorted(
      (left, right) =>
        left.startTime + left.duration - (right.startTime + right.duration)
    );
    // SAFETY: The observer only subscribes to the entry types in this union.
    for (const entry of ordered as (VitalEntry | PerformanceResourceTiming)[]) {
      route(entry);
    }
    each((tracker) => tracker.settle?.());
  };
  const types = entryTypes(trackers, soft);
  const observer = types.length
    ? new PerformanceObserver((list) => deliver(list.getEntries()))
    : undefined;
  for (const type of types) {
    const init: EventObserverInit = { buffered: true, type };
    if (type === "event") {
      init.durationThreshold = durationThreshold;
    }
    observer?.observe(init);
  }
  signal.addEventListener("abort", () => observer?.disconnect());

  const finalize = (includeLcp: boolean) => {
    deliver(observer?.takeRecords() ?? []);
    schedule.settle();
    each((tracker, name) => {
      if (includeLcp || name !== "LCP") {
        tracker.finalize?.();
      }
    });
  };
  globalThis.addEventListener(
    "visibilitychange",
    ({ isTrusted, timeStamp }) => {
      if (document.visibilityState === "hidden") {
        visibility.hide(timeStamp);
        // LCP ends with the first real input or page hide. A script can only fake the event.
        finalize(isTrusted);
      }
    },
    { capture: true, signal }
  );
  globalThis.addEventListener(
    "pageshow",
    ({ persisted, timeStamp }) => {
      if (persisted) {
        schedule.soon(() => visibility.refresh());
        each((tracker) => tracker.restore?.(timeStamp));
      }
    },
    { capture: true, signal }
  );
  return () => finalize(true);
};

/** Measure Core Web Vitals, FCP and TTFB until the returned client is disposed. */
export const observeVitals = (
  onMetric: (metric: Metric) => void,
  options: VitalsOptions = {}
): VitalsClient => {
  const controller = new AbortController();
  const { signal } = controller;
  let finalize: (() => void) | undefined;
  const start = () => {
    const { durationThreshold = 40, generateTarget, idPrefix = "v6" } = options;
    const interim = new Set(select(options.reportAllChanges));
    const visit = documentVisit();
    const resources: PerformanceResourceTiming[] = [];
    const context: Context = {
      describe: (node) => generateTarget?.(node) ?? describeNode(node),
      gauge: <Name extends MetricName>(
        name: Name,
        attribute: GaugeOptions<Name>["attribute"],
        value?: number
      ) => {
        // SAFETY: A metric with one name is always a member of the union of all metrics.
        const notify = onMetric as GaugeOptions<Name>["emit"];
        // A listener can dispose the client in the middle of a delivery.
        const emit: typeof notify = (metric) => {
          if (!signal.aborted) {
            notify(metric);
          }
        };
        const everyChange = interim.has(name);
        return new Gauge(
          { attribute, emit, everyChange, idPrefix, name },
          visit,
          value
        );
      },
      includeProcessedEvents: options.includeProcessedEvents ?? false,
      resources,
      schedule: createSchedule(signal),
      signal,
      soft: new Set(
        supportsSoftNavigations() ? select(options.softNavigations) : []
      ),
      visibility: new Visibility(),
    };
    const trackers = createTrackers(
      context,
      new Set(options.metrics ?? allMetrics)
    );
    finalize = connect(trackers, resources, context, durationThreshold);
  };
  whenActivated(start, signal);
  return {
    dispose() {
      controller.abort();
    },
    finalize() {
      if (!signal.aborted) {
        finalize?.();
      }
    },
  };
};
