import type {
  AnimationFrameEntry,
  EventEntry,
  LargestPaintEntry,
  LayoutShiftEntry,
  SoftNavigationEntry,
  VitalEntry,
} from "./vitals-entries.js";
import type {
  Gauge,
  MetricAttributor,
  MetricName,
  MetricRating,
  Visit,
} from "./vitals-metrics.js";
import type { Schedule, Visibility } from "./vitals-page.js";

declare global {
  interface Window {
    PerformanceSoftNavigation?: { readonly prototype: SoftNavigationEntry };
  }
}

/** One metric's reaction to entries and page events. */
export interface Tracker {
  entry?: (entry: VitalEntry) => void;
  /** Report the last value of the visit. */
  finalize?: () => void;
  navigate?: (visit: Visit) => void;
  restore?: (time: number) => void;
  /** Runs after each delivered group of entries. */
  settle?: () => void;
}

export interface ClsAttributionHook {
  attribute: MetricAttributor<"CLS">;
  onEntry: (entry: LayoutShiftEntry) => void;
}
export interface InpAttributionHook {
  attribute: MetricAttributor<"INP">;
  onEntry: (entry: EventEntry) => void;
  onLongFrame: (entry: AnimationFrameEntry) => void;
  onPrune: (ids: ReadonlySet<number>) => void;
  onReset: () => void;
}
export interface LcpAttributionHook {
  attribute: MetricAttributor<"LCP">;
  onPaint: (entry: LargestPaintEntry) => void;
}
export interface AttributionSession {
  createCls: () => ClsAttributionHook;
  createInp: () => InpAttributionHook;
  createLcp: () => LcpAttributionHook;
  fcp: MetricAttributor<"FCP">;
  onResource: (entry: PerformanceResourceTiming) => void;
  rate: (name: MetricName, value: number) => MetricRating;
  ttfb: MetricAttributor<"TTFB">;
}

export interface Context {
  readonly attribution?: AttributionSession | undefined;
  readonly gauge: <Name extends MetricName>(
    name: Name,
    attribute?: MetricAttributor<Name>,
    value?: number
  ) => Gauge<Name>;
  readonly schedule: Schedule;
  readonly signal: AbortSignal;
  readonly since: number;
  readonly soft: ReadonlySet<MetricName>;
  readonly visibility: Visibility;
}

export const supports = (type: string) =>
  globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type) ?? false;

/** Whether the browser reports soft navigations with their largest paint. */
export const supportsSoftNavigations = () =>
  supports("soft-navigation") &&
  "getLargestInteractionContentfulPaint" in
    (window.PerformanceSoftNavigation?.prototype ?? {});

export const softVisit = (entry: SoftNavigationEntry): Visit => ({
  entry,
  navigationId: entry.navigationId,
  navigationInteractionId: entry.interactionId,
  navigationStartTime: entry.startTime,
  navigationType: "soft-navigation",
  navigationURL: entry.name,
});
export const restoredVisit = (visit: Visit, time: number): Visit => {
  const { entry: _, ...rest } = visit;
  return {
    ...rest,
    navigationStartTime: time,
    navigationType: "back-forward-cache",
  };
};
