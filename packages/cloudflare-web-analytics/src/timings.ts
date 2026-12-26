const names = [
  "nextHopProtocol",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "connectEnd",
  "secureConnectionStart",
  "redirectStart",
  "redirectEnd",
  "requestStart",
  "responseStart",
  "responseEnd",
  "domInteractive",
  "domComplete",
  "loadEventStart",
  "loadEventEnd",
  "finalResponseHeadersStart",
  "firstInterimResponseStart",
  "transferSize",
  "decodedBodySize",
] as const;
/** These are zero unless the page used a redirect or a secure connection. */
const optional = new Set<string>([
  "redirectEnd",
  "redirectStart",
  "secureConnectionStart",
]);

type LoadTimings = Partial<Record<(typeof names)[number], number | string>>;
interface MemoryInfo {
  jsHeapSizeLimit: number;
  totalJSHeapSize: number;
  usedJSHeapSize: number;
}
interface HostPerformance extends Performance {
  memory?: MemoryInfo;
}
interface PageEntry extends Omit<
  PerformanceNavigationTiming,
  keyof LoadTimings
> {
  deliveryType?: string;
}

/** Which Server-Timing metrics to report. */
export interface ServerTimingOptions {
  /** Report resources whose address starts with one of these. */
  location_startswith?: string[];
  /** The metrics to report, by name. */
  name?: Record<string, boolean>;
}

/** Describe how the document loaded, in whole milliseconds. */
export const loadTimings = () => {
  // SAFETY: Navigation entries have every member of this type, apart from optional ones.
  const [entry] = performance.getEntriesByType("navigation") as (PageEntry &
    LoadTimings)[];
  if (!entry) {
    return { timings: {}, version: 1 };
  }
  const timingsV2: LoadTimings = {};
  for (const name of names) {
    const value = entry[name];
    if (
      value !== undefined &&
      !(optional.has(name) && Number(value) <= entry.startTime)
    ) {
      timingsV2[name] = name === "nextHopProtocol" ? value : Math.ceil(+value);
    }
  }
  return { dt: entry.deliveryType || undefined, timingsV2, version: 2 };
};

/** Chromium reports the size of the heap. */
export const heapSizes = () => {
  const { memory }: HostPerformance = performance;
  if (!memory) {
    return;
  }
  const { jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize } = memory;
  return { jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize };
};

export const paintTime = (name: "first-contentful-paint" | "first-paint") => {
  const entry = performance
    .getEntriesByType("paint")
    .find((paint) => paint.name === name);
  return Math.ceil(entry?.startTime ?? 0);
};

/** Collect the chosen Server-Timing metrics of the page and its resources. */
export const serverTimings = (options: ServerTimingOptions | undefined) => {
  if (!options) {
    return;
  }
  const { location_startswith: prefixes = [], name: wanted = {} } = options;
  // SAFETY: Both kinds of entry extend the resource timing interface.
  const entries = ["navigation", "resource"].flatMap((type) =>
    performance.getEntriesByType(type)
  ) as PerformanceResourceTiming[];
  return entries.flatMap((entry) => {
    const isResource = entry.entryType === "resource";
    if (
      (isResource &&
        !prefixes.some((prefix) => entry.name.startsWith(prefix))) ||
      !URL.canParse(entry.name)
    ) {
      return [];
    }
    const { origin, pathname } = new URL(entry.name);
    return (entry.serverTiming ?? [])
      .filter(({ name }) => wanted[name])
      .map(({ description, duration, name }) => ({
        desc: description,
        dur: duration,
        location: isResource ? origin + pathname : undefined,
        name,
      }));
  });
};
