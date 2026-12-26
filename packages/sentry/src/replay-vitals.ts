import { observeVitals } from "@ownside/core/vitals";
import type { Metric } from "@ownside/core/vitals";
import type { Mirror } from "@ownside/replay/mirror";

import { wallSeconds } from "./clock.js";
import { objectOf } from "./detail.js";
import type { Loose } from "./detail.js";
import type { Hub } from "./hub.js";
import { absoluteTime, watchEntries } from "./performance-entries.js";

/** A measured period that the recording shows on its timeline. Times are seconds. */
export interface ReplaySpan {
  type: string;
  name: string;
  start: number;
  end: number;
  data?: Loose | undefined;
}

const requests = new Set(["fetch", "xmlhttprequest"]);
const describeEntry = (entry: PerformanceEntry): ReplaySpan | undefined => {
  const { entryType, name, startTime } = entry;
  const start = absoluteTime(startTime);
  if (entry instanceof PerformanceNavigationTiming) {
    if (entry.duration === 0) {
      return;
    }
    return {
      data: {
        decodedBodySize: entry.decodedBodySize,
        domComplete: entry.domComplete,
        domContentLoadedEventEnd: entry.domContentLoadedEventEnd,
        domContentLoadedEventStart: entry.domContentLoadedEventStart,
        domInteractive: entry.domInteractive,
        duration: entry.duration,
        encodedBodySize: entry.encodedBodySize,
        loadEventEnd: entry.loadEventEnd,
        loadEventStart: entry.loadEventStart,
        redirectCount: entry.redirectCount,
        size: entry.transferSize,
      },
      end: absoluteTime(entry.domComplete),
      name,
      start,
      type: `navigation.${entry.type}`,
    };
  }
  if (entry instanceof PerformanceResourceTiming) {
    const { initiatorType } = entry;
    if (requests.has(initiatorType)) {
      return;
    }
    return {
      data: {
        decodedBodySize: entry.decodedBodySize,
        encodedBodySize: entry.encodedBodySize,
        size: entry.transferSize,
        statusCode: entry.responseStatus,
      },
      end: absoluteTime(entry.responseEnd),
      name,
      start,
      type: `resource.${initiatorType}`,
    };
  }
  return { end: start + entry.duration, name, start, type: entryType };
};

const vitalNames: Partial<Record<Metric["name"], string>> = {
  CLS: "cumulative-layout-shift",
  INP: "interaction-to-next-paint",
  LCP: "largest-contentful-paint",
};
const describeVital = (
  metric: Metric,
  mirror: Mirror | undefined
): ReplaySpan => {
  const idOf = (node: Node | null | undefined) => mirror?.id(node) ?? -1;
  const { rating, value } = metric;
  const data: Loose = { rating, size: value, value };
  if (metric.name === "CLS") {
    const shifts = metric.entries.map((entry) => ({
      nodes: (entry.sources ?? []).flatMap(({ node }) => (node ? [node] : [])),
      value: entry.value,
    }));
    data.nodeIds = shifts.flatMap(({ nodes }) => nodes).map(idOf);
    data.attributions = shifts.map(({ nodes, value: shift }) => ({
      nodeIds: nodes.length > 0 ? nodes.map(idOf) : undefined,
      value: shift,
    }));
  } else if (metric.name === "LCP") {
    const element = metric.entries.at(-1)?.element;
    data.nodeIds = element ? [idOf(element)] : undefined;
  } else if (metric.name === "INP") {
    const target = metric.entries.at(-1)?.target;
    data.nodeIds = target ? [idOf(target)] : undefined;
  }
  const time = absoluteTime(value);
  return {
    data,
    end: time,
    name: vitalNames[metric.name] ?? metric.name,
    start: time,
    type: "web-vital",
  };
};

/** Collect page timings and web vitals between two segments. */
export class ReplayTimeline {
  #entries = new Set<PerformanceEntry>();
  #vitals: ReplaySpan[] = [];
  #active = false;
  #start: (() => void) | undefined;

  constructor(hub: Hub, mirror: () => Mirror | undefined) {
    this.#start = () => {
      for (const type of ["navigation", "paint", "resource"]) {
        watchEntries(hub, type, (entries) => {
          if (this.#active) {
            for (const entry of entries) {
              this.#entries.add(entry);
            }
          }
        });
      }
      const vitals = observeVitals(
        (metric) => {
          if (this.#active) {
            this.#vitals.push(describeVital(metric, mirror()));
          }
        },
        { metrics: ["LCP", "CLS", "INP"], reportAllChanges: ["LCP", "CLS"] }
      );
      hub.onDispose(() => vitals.dispose());
    };
  }
  start() {
    this.#active = true;
    this.#start?.();
    this.#start = undefined;
  }
  stop() {
    this.#active = false;
  }
  clear() {
    this.#entries = new Set();
    this.#vitals = [];
  }
  /** Take what was measured since the last call. */
  take(): ReplaySpan[] {
    const spans = [...this.#entries].flatMap((entry) => {
      const span = describeEntry(entry);
      return span ? [span] : [];
    });
    const all = [...spans, ...this.#vitals];
    this.clear();
    return all;
  }
}

interface Heap {
  jsHeapSizeLimit: number;
  totalJSHeapSize: number;
  usedJSHeapSize: number;
}
/** How much memory the page uses, in browsers that say so. */
export const memorySpan = (): ReplaySpan | undefined => {
  const { memory }: { memory?: Heap } = objectOf(performance);
  if (!memory) {
    return;
  }
  const { jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize } = memory;
  const now = wallSeconds();
  return {
    data: { memory: { jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize } },
    end: now,
    name: "memory",
    start: now,
    type: "memory",
  };
};
