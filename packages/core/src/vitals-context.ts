import type { SoftNavigationEntry, VitalEntry } from "./vitals-entries.js";
import type {
  Gauge,
  GaugeOptions,
  MetricName,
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

export interface Context {
  readonly describe: (node: Node) => string;
  readonly gauge: <Name extends MetricName>(
    name: Name,
    attribute: GaugeOptions<Name>["attribute"],
    value?: number
  ) => Gauge<Name>;
  readonly includeProcessedEvents: boolean;
  readonly resources: readonly PerformanceResourceTiming[];
  readonly schedule: Schedule;
  readonly signal: AbortSignal;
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
