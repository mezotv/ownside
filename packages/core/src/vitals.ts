import { createAttributionSession } from "./vitals-attribution.js";
import {
  softVisit,
  supports,
  supportsSoftNavigations,
} from "./vitals-context.js";
import type { AttributionSession, Context, Tracker } from "./vitals-context.js";
import type { VitalEntry } from "./vitals-entries.js";
import { trackLcp } from "./vitals-largest.js";
import { trackFcp, trackTtfb } from "./vitals-load.js";
import { Gauge } from "./vitals-metrics.js";
import type {
  BasicMetric,
  GaugeOptions,
  Metric,
  MetricAttributor,
  MetricName,
} from "./vitals-metrics.js";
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
export { documentVisit } from "./vitals-page.js";
export { describeNode } from "./vitals-entries.js";
export type {
  BasicMetric,
  BasicMetricOf,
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

export interface BasicVitalsOptions {
  /** The shortest event to observe for INP, in milliseconds. Defaults to 40. */
  durationThreshold?: number;
  /** The first part of every metric ID. Defaults to `v6`. */
  idPrefix?: string;
  /** Metrics to measure. Defaults to all five. */
  metrics?: readonly MetricName[];
  /** Report interim LCP, CLS and INP values instead of only final ones. */
  reportAllChanges?: Selection;
  /** Start a new visit at each soft navigation, in browsers that detect them. */
  softNavigations?: Selection;
}

export interface VitalsOptions extends BasicVitalsOptions {
  /** Override the selector stored for an element. Return undefined to keep the default. */
  generateTarget?: (node: Node) => string | undefined;
  /** Keep the event entries behind each INP frame. They hold references to DOM nodes. */
  includeProcessedEvents?: boolean;
}

export interface VitalsClient {
  /** Report the final values so far, as if the page were hidden. */
  finalize: () => void;
  /** Stop observing. Pending values are discarded. */
  dispose: () => void;
}

const allMetrics: readonly MetricName[] = ["CLS", "FCP", "INP", "LCP", "TTFB"];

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
  soft: ReadonlySet<MetricName>,
  hasAttribution: boolean
) => {
  const types = new Set(
    [...trackers.keys()].flatMap((name) => [...required[name]])
  );
  if (trackers.has("INP")) {
    types.add("first-input");
    if (hasAttribution) {
      types.add("long-animation-frame");
    }
  }
  if (trackers.has("LCP")) {
    if (hasAttribution) {
      types.add("resource");
    }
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
  { attribution, schedule, signal, since, soft, visibility }: Context,
  durationThreshold: number
) => {
  const each = (run: (tracker: Tracker, name: MetricName) => void) => {
    for (const [name, tracker] of trackers) {
      run(tracker, name);
    }
  };
  const route = (entry: VitalEntry | PerformanceResourceTiming) => {
    if (entry instanceof PerformanceResourceTiming) {
      attribution?.onResource(entry);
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
      // A late grant may use the initial paint to enable CLS, but never
      // include earlier layout shifts, interactions or resource entries.
      if (entry.startTime >= since || entry.entryType === "paint") {
        route(entry);
      }
    }
    each((tracker) => tracker.settle?.());
  };
  const types = entryTypes(trackers, soft, Boolean(attribution));
  const observer = types.length
    ? new PerformanceObserver((list) => deliver(list.getEntries()))
    : undefined;
  signal.addEventListener("abort", () => observer?.disconnect());
  for (const type of types) {
    const init: EventObserverInit = { buffered: true, type };
    if (type === "event") {
      init.durationThreshold = durationThreshold;
    }
    observer?.observe(init);
  }

  const drain = () => {
    deliver(observer?.takeRecords() ?? []);
    schedule.settle();
  };
  const finalize = (includeLcp: boolean) => {
    drain();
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
  return { drain, finalize: () => finalize(true) };
};

const runVitals = (
  onMetric: (metric: BasicMetric | Metric, final: boolean) => void,
  options: BasicVitalsOptions,
  attribution?: AttributionSession,
  shared = false,
  since = 0
): VitalsClient => {
  const controller = new AbortController();
  const { signal } = controller;
  let finalize: (() => void) | undefined;
  const start = () => {
    const { durationThreshold = 40, idPrefix = "v6" } = options;
    const interim = new Set(select(options.reportAllChanges));
    const visit = documentVisit();
    const context: Context = {
      attribution,
      gauge: <Name extends MetricName>(
        name: Name,
        attribute?: MetricAttributor<Name>,
        value?: number
      ) => {
        // SAFETY: A metric with one name is always a member of the union of all metrics.
        const notify = onMetric as GaugeOptions<Name>["emit"];
        // A listener can dispose the client in the middle of a delivery.
        const emit: typeof notify = (metric, final) => {
          if (!signal.aborted) {
            notify(metric, final);
          }
        };
        const decorate: GaugeOptions<Name>["decorate"] =
          attribution && attribute
            ? (metric, currentVisit) => ({
                ...metric,
                attribution: attribute(
                  metric.value,
                  metric.entries,
                  currentVisit
                ),
                rating: attribution.rate(name, metric.value),
              })
            : undefined;
        const everyChange = interim.has(name);
        return new Gauge(
          { decorate, emit, everyChange, idPrefix, name, repeatFinal: shared },
          visit,
          value
        );
      },
      schedule: createSchedule(signal),
      signal,
      since,
      soft: new Set(
        supportsSoftNavigations() ? select(options.softNavigations) : []
      ),
      visibility: new Visibility(),
    };
    const trackers = createTrackers(
      context,
      new Set(options.metrics ?? allMetrics)
    );
    const connection = connect(trackers, context, durationThreshold);
    finalize = shared ? connection.drain : connection.finalize;
  };
  try {
    whenActivated(start, signal);
  } catch (error) {
    controller.abort();
    throw error;
  }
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

/** Measure Core Web Vitals, FCP and TTFB without attribution or ratings. */
export const observeBasicVitals = (
  onMetric: (metric: BasicMetric) => void,
  options: BasicVitalsOptions = {}
): VitalsClient => runVitals((metric) => onMetric(metric), options);

const observe = (
  onMetric: (metric: Metric, final: boolean) => void,
  options: VitalsOptions,
  shared: boolean,
  since: number
) =>
  runVitals(
    (metric, final) => {
      if ("rating" in metric) {
        onMetric(metric, final);
      }
    },
    options,
    createAttributionSession(options, since),
    shared,
    since
  );

/** Measure Core Web Vitals, FCP and TTFB until the returned client is disposed. */
export const observeVitals = (
  onMetric: (metric: Metric) => void,
  options: VitalsOptions = {}
): VitalsClient => observe((metric) => onMetric(metric), options, false, 0);

interface Reading {
  metric: Metric;
  final: boolean;
}

/** One set of trackers for a handler. Each subscriber owns its reporting schedule. */
export const shareVitals = (since = 0) => {
  const latest = new Map<MetricName, Reading>();
  const listeners = new Set<(reading: Reading) => void>();
  let closed = false;
  let visitStart = 0;
  const source = observe(
    (metric, final) => {
      if (
        since &&
        (metric.name === "TTFB" || metric.name === "FCP") &&
        metric.navigationStartTime < since &&
        (metric.entries[0]?.startTime ?? 0) < since
      ) {
        return;
      }
      if (metric.navigationStartTime > visitStart) {
        latest.clear();
        visitStart = metric.navigationStartTime;
      }
      const reading = { final, metric };
      if (metric.navigationStartTime === visitStart) {
        latest.set(metric.name, reading);
      }
      for (const listener of listeners) {
        listener(reading);
      }
    },
    { reportAllChanges: true, softNavigations: true },
    true,
    since
  );

  const subscribe: typeof observeVitals = (notify, options = {}) => {
    const { idPrefix } = options;
    const interim = select(options.reportAllChanges);
    const soft = select(options.softNavigations);
    const sent = new Map<MetricName, { id: string; value: number }>();
    const receive = ({ metric, final }: Reading) => {
      const { id, name, value } = metric;
      if (
        (!final && !interim.includes(name)) ||
        (options.metrics && !options.metrics.includes(name)) ||
        (metric.navigationType === "soft-navigation" && !soft.includes(name))
      ) {
        return;
      }
      const previous = sent.get(name);
      const last = previous?.id === id ? previous.value : undefined;
      if (last === value) {
        return;
      }
      sent.set(name, { id, value });
      try {
        notify({
          ...metric,
          delta: value - (last ?? 0),
          id: idPrefix === undefined ? id : id.replace(/^v6/u, () => idPrefix),
        });
      } catch (error) {
        globalThis.reportError?.(error);
      }
    };
    const replay = (finish: boolean) => {
      for (const reading of latest.values()) {
        if (!listeners.has(receive)) {
          break;
        }
        receive(finish ? { ...reading, final: true } : reading);
      }
    };
    if (!closed) {
      listeners.add(receive);
      // Clients that wait for remote settings can still get this visit's load metrics.
      replay(false);
    }
    return {
      dispose: () => {
        listeners.delete(receive);
      },
      // A vendor's timeout must not end LCP for other subscribers.
      finalize() {
        if (listeners.has(receive)) {
          source.finalize();
          replay(true);
        }
      },
    };
  };
  return {
    dispose() {
      closed = true;
      listeners.clear();
      latest.clear();
      source.dispose();
    },
    subscribe,
  };
};
