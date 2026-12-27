import { shareVitals } from "@ownside/core/vitals";
import type {
  MetricName,
  MetricRating,
  observeVitals,
} from "@ownside/core/vitals";

type Timing = "long_task" | "network_request" | "resource_load";

export type RumEvent =
  | {
      name: "web_vitals";
      data: {
        metric: MetricName;
        value: number;
        delta: number;
        rating: MetricRating;
      };
    }
  | { name: "page_leave"; data: { duration_ms: number } }
  | { name: "runtime_error"; data: { errors: number; rejections: number } }
  | {
      name: Timing;
      data: { count: number; duration_ms: number; max_ms: number };
    };

export interface CaptureOptions {
  /** Automatic views remain on by default. Explicit true also reports page leaves. */
  pageViews?: boolean;
  webVitals?: boolean;
  errors?: boolean;
  longTasks?: boolean;
  network?: boolean;
  resources?: boolean;
  /** Fraction of handlers that report shared RUM. Does not sample page views. */
  sampleRate?: number;
  /** Receive the same scalar measurements as the event adapters. */
  onEvent?: (event: RumEvent) => void;
}

export interface VitalSource {
  enabled: boolean;
  measure: typeof observeVitals;
}
const inactive = () => {
  // No observer was started for this handler.
};
const disabled: VitalSource = {
  enabled: false,
  measure: () => ({ dispose: inactive, finalize: inactive }),
};

const timingOf = (entry: PerformanceEntry): Timing => {
  if (entry.entryType === "longtask") {
    return "long_task";
  }
  const initiator = "initiatorType" in entry && entry.initiatorType;
  return initiator === "fetch" || initiator === "xmlhttprequest"
    ? "network_request"
    : "resource_load";
};

/** Keep fixed-size counters only. Sending per request would measure our own sends in a loop. */
const observeTimings = (
  options: CaptureOptions,
  signal: AbortSignal,
  since: number
) => {
  const enabled = {
    long_task: options.longTasks,
    network_request: options.network,
    resource_load: options.resources,
  };
  const totals = new Map<
    Timing,
    { count: number; duration_ms: number; max_ms: number }
  >();
  const collect = (entries: PerformanceEntryList) => {
    for (const entry of entries) {
      const name = timingOf(entry);
      if (enabled[name] !== true || signal.aborted || entry.startTime < since) {
        continue;
      }
      const total = totals.get(name) ?? { count: 0, duration_ms: 0, max_ms: 0 };
      total.count += 1;
      total.duration_ms += entry.duration;
      total.max_ms = Math.max(total.max_ms, entry.duration);
      totals.set(name, total);
    }
  };
  const types = globalThis.PerformanceObserver?.supportedEntryTypes?.filter(
    (type) =>
      (type === "longtask" && options.longTasks) ||
      (type === "resource" && (options.network || options.resources))
  );
  let observer: PerformanceObserver | undefined;
  if (types?.length) {
    observer = new PerformanceObserver((list) => collect(list.getEntries()));
    observer.observe({ entryTypes: types });
    signal.addEventListener("abort", () => observer?.disconnect());
  }
  return () => {
    collect(observer?.takeRecords() ?? []);
    const readings = [...totals].map(([name, data]) => ({ data, name }));
    totals.clear();
    return readings;
  };
};

const observePage = (
  options: CaptureOptions,
  signal: AbortSignal,
  since: number,
  emit: (event: RumEvent) => void
) => {
  let errors = 0;
  let rejections = 0;
  if (options.errors === true) {
    window.addEventListener(
      "error",
      () => {
        errors += 1;
      },
      { signal }
    );
    window.addEventListener(
      "unhandledrejection",
      () => {
        rejections += 1;
      },
      { signal }
    );
  }
  const take = observeTimings(options, signal, since);
  let started = performance.now();
  let hidden = document.visibilityState === "hidden";
  let flushing = false;
  const flush = () => {
    if (signal.aborted || flushing) {
      return;
    }
    const now = performance.now();
    const readings: RumEvent[] = take();
    if (errors || rejections) {
      readings.push({ data: { errors, rejections }, name: "runtime_error" });
      errors = 0;
      rejections = 0;
    }
    if (!hidden && options.pageViews === true) {
      readings.push({
        data: { duration_ms: now - started },
        name: "page_leave",
      });
    }
    started = now;
    flushing = true;
    try {
      for (const reading of readings) {
        if (!signal.aborted) {
          emit(reading);
        }
      }
    } finally {
      flushing = false;
    }
  };
  const hide = () => {
    flush();
    hidden = true;
  };
  const show = () => {
    if (hidden && document.visibilityState === "visible") {
      started = performance.now();
      hidden = false;
    }
  };
  window.addEventListener("pagehide", hide, { capture: true, signal });
  window.addEventListener("pageshow", show, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        hide();
      } else {
        show();
      }
    },
    { capture: true, signal }
  );
  return flush;
};

export const startCapture = (
  options: CaptureOptions,
  sampled: boolean,
  since: number,
  emit: (event: RumEvent) => void
) => {
  const controller = new AbortController();
  const { signal } = controller;
  const source =
    sampled && options.webVitals === true ? shareVitals(since) : undefined;
  source?.subscribe(
    ({ name, value, rating, delta }) =>
      emit({
        data: { delta, metric: name, rating, value },
        name: "web_vitals",
      }),
    { softNavigations: true }
  );
  let vitals = options.webVitals === undefined ? undefined : disabled;
  if (source) {
    vitals = { enabled: true, measure: source.subscribe };
  }
  const dispose = () => {
    controller.abort();
    source?.dispose();
  };
  if (
    !sampled ||
    !(
      options.errors ||
      options.longTasks ||
      options.network ||
      options.resources ||
      options.pageViews
    )
  ) {
    return { dispose, vitals };
  }
  try {
    const flush = observePage(options, signal, since, emit);
    return { dispose, flush, vitals };
  } catch (error) {
    dispose();
    throw error;
  }
};
