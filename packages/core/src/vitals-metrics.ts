import type {
  AnimationFrameEntry,
  AnimationFrameScript,
  EventEntry,
  LargestPaintEntry,
  LayoutShiftEntry,
  LayoutShiftSource,
  LoadState,
  NavigationEntry,
  PaintEntry,
  SoftNavigationEntry,
} from "./vitals-entries.js";

export type MetricName = "CLS" | "FCP" | "INP" | "LCP" | "TTFB";
export type MetricRating = "good" | "needs-improvement" | "poor";
export type VitalNavigationType =
  | "back-forward"
  | "back-forward-cache"
  | "navigate"
  | "prerender"
  | "reload"
  | "restore"
  | "soft-navigation";

export interface ClsAttribution {
  largestShiftEntry?: LayoutShiftEntry;
  largestShiftSource?: LayoutShiftSource;
  largestShiftTarget?: string | undefined;
  largestShiftTime?: number;
  largestShiftValue?: number;
  loadState?: LoadState;
}
export interface FcpAttribution {
  fcpEntry?: PaintEntry | undefined;
  firstByteToFCP: number;
  loadState: LoadState;
  navigationEntry?: NavigationEntry | SoftNavigationEntry | undefined;
  timeToFirstByte: number;
}
export type InpSubpart =
  | "input-delay"
  | "presentation-delay"
  | "processing-duration";
export interface InpAttribution {
  inputDelay: number;
  interactionTarget?: string | undefined;
  interactionTime?: number;
  interactionType?: "keyboard" | "pointer";
  loadState: LoadState;
  longAnimationFrameEntries: readonly AnimationFrameEntry[];
  longestScript?: {
    entry: AnimationFrameScript;
    intersectingDuration: number;
    subpart: InpSubpart;
  };
  nextPaintTime?: number;
  presentationDelay: number;
  processedEventEntries: readonly EventEntry[];
  processingDuration: number;
  totalPaintDuration?: number;
  totalScriptDuration?: number;
  totalStyleAndLayoutDuration?: number;
  totalUnattributedDuration?: number;
}
export interface LcpAttribution {
  elementRenderDelay: number;
  lcpEntry?: LargestPaintEntry;
  lcpResourceEntry?: PerformanceResourceTiming;
  navigationEntry?: NavigationEntry | SoftNavigationEntry;
  resourceLoadDelay: number;
  resourceLoadDuration: number;
  target?: string | undefined;
  timeToFirstByte: number;
  url?: string;
}
export interface TtfbAttribution {
  cacheDuration: number;
  connectionDuration: number;
  dnsDuration: number;
  navigationEntry?: NavigationEntry | SoftNavigationEntry | undefined;
  requestDuration: number;
  waitingDuration: number;
}

export interface Attributions {
  CLS: ClsAttribution;
  FCP: FcpAttribution;
  INP: InpAttribution;
  LCP: LcpAttribution;
  TTFB: TtfbAttribution;
}
export interface Entries {
  CLS: LayoutShiftEntry;
  FCP: PaintEntry;
  INP: EventEntry;
  LCP: LargestPaintEntry;
  TTFB: NavigationEntry | SoftNavigationEntry;
}

/** The page view that a metric describes: a document load, a cache restore or a soft navigation. */
export interface Visit {
  readonly entry?: SoftNavigationEntry;
  readonly navigationId: number;
  readonly navigationInteractionId: number | undefined;
  /** Zero for a document load, otherwise the restore or soft navigation time. */
  readonly navigationStartTime: number;
  readonly navigationType: VitalNavigationType;
  readonly navigationURL: string | undefined;
}
export interface BasicMetricOf<Name extends MetricName> extends Omit<
  Visit,
  "entry"
> {
  /** The change since the previous report with the same ID. */
  readonly delta: number;
  readonly entries: readonly Entries[Name][];
  readonly id: string;
  readonly name: Name;
  readonly value: number;
}
export type BasicMetric = {
  [Name in MetricName]: BasicMetricOf<Name>;
}[MetricName];
export interface MetricOf<Name extends MetricName> extends BasicMetricOf<Name> {
  readonly attribution: Attributions[Name];
  readonly rating: MetricRating;
}
export type Metric = { [Name in MetricName]: MetricOf<Name> }[MetricName];

/** Boundaries between good, needs-improvement and poor. */
export const vitalThresholds: Readonly<
  Record<MetricName, readonly [good: number, poor: number]>
> = {
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  INP: [200, 500],
  LCP: [2500, 4000],
  TTFB: [800, 1800],
};

export const rateVital = (name: MetricName, value: number): MetricRating => {
  const [good, poor] = vitalThresholds[name];
  if (value <= good) {
    return "good";
  }
  return value <= poor ? "needs-improvement" : "poor";
};

const metricId = (prefix: string) => {
  const digits = Math.floor(Math.random() * 9e12) + 1e12;
  return `${prefix}-${Date.now()}-${digits}`;
};

export type MetricAttributor<Name extends MetricName> = (
  value: number,
  entries: readonly Entries[Name][],
  visit: Visit
) => Attributions[Name];

export interface GaugeOptions<Name extends MetricName> {
  decorate?:
    | ((
        metric: BasicMetricOf<Name>,
        visit: Visit
      ) => BasicMetricOf<Name> | MetricOf<Name>)
    | undefined;
  emit: (metric: BasicMetricOf<Name> | MetricOf<Name>, final: boolean) => void;
  /** A shared observer also has subscribers waiting for the first final value. */
  repeatFinal?: boolean;
  everyChange: boolean;
  idPrefix: string;
  name: Name;
}

/** Hold one metric for the current visit and decide when a change is worth a report. */
export class Gauge<Name extends MetricName> {
  readonly #options: GaugeOptions<Name>;
  #entries: readonly Entries[Name][] = [];
  #id: string;
  #reported: number | undefined;
  #interim = false;
  #value: number | undefined;
  visit: Visit;
  constructor(options: GaugeOptions<Name>, visit: Visit, value?: number) {
    this.#options = options;
    this.#id = metricId(options.idPrefix);
    this.#value = value;
    this.visit = visit;
  }
  get value() {
    return this.#value;
  }
  begin(visit: Visit, value?: number) {
    this.#entries = [];
    this.#id = metricId(this.#options.idPrefix);
    this.#reported = undefined;
    this.#value = value;
    this.visit = visit;
  }
  set(value: number, entries: readonly Entries[Name][] = []) {
    this.#entries = entries;
    this.#value = value;
  }
  /** Emit the value if it changed. Interim values need `everyChange`, final values do not. */
  report(final = false) {
    const { decorate, emit, everyChange, idPrefix: _, name } = this.#options;
    const value = this.#value;
    if (
      value === undefined ||
      (value === this.#reported &&
        !(final && this.#interim && this.#options.repeatFinal)) ||
      !(final || everyChange)
    ) {
      return;
    }
    const delta = value - (this.#reported ?? 0);
    this.#reported = value;
    this.#interim = !final;
    const { entry: _entry, ...visit } = this.visit;
    const base: BasicMetricOf<Name> = {
      ...visit,
      delta,
      entries: this.#entries,
      id: this.#id,
      name,
      value,
    };
    try {
      emit(decorate ? decorate(base, this.visit) : base, final);
    } catch (error) {
      // One failing listener must not stop the remaining metrics.
      globalThis.reportError?.(error);
    }
  }
}
