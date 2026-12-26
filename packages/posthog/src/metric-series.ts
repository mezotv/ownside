import { encodeAttributes, nanoseconds } from "./otlp.js";
import { stringify } from "./values.js";
import type { Properties } from "./values.js";

export type MetricType = "count" | "gauge" | "histogram";
export interface MetricSample {
  type: MetricType;
  name: string;
  value: number;
  unit?: string | undefined;
  attributes?: Properties | undefined;
  /** Upper limits of a histogram's buckets, in ascending order. */
  bounds?: number[] | undefined;
}

export const defaultBounds: readonly number[] = [
  0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10_000,
];
export const areBounds = (bounds: readonly number[]) =>
  Array.isArray(bounds) &&
  bounds.length > 0 &&
  bounds.every(
    (bound, index) =>
      Number.isFinite(bound) &&
      (index === 0 || (bounds[index - 1] ?? 0) < bound)
  );
export const seriesKey = (
  { name, type, unit = "" }: Omit<MetricSample, "value">,
  attributes?: Properties
) => {
  const labels = Object.entries(attributes ?? {})
    .map(([key, value]) => `${stringify(key)}:${stringify(value)}`)
    .toSorted();
  return [type, name, unit, labels.join(",")].join("\0");
};

/** The samples of one metric with one set of attributes, summed up. */
export class Series {
  readonly name: string;
  readonly type: MetricType;
  readonly unit: string | undefined;
  readonly #attributes: Properties;
  readonly #bounds: readonly number[];
  readonly #buckets: number[];
  #start = Date.now();
  #count = 0;
  #sum = 0;
  #last = 0;
  #lowest = Number.POSITIVE_INFINITY;
  #highest = Number.NEGATIVE_INFINITY;

  constructor(
    { attributes, name, type, unit }: MetricSample,
    bounds: readonly number[] = defaultBounds
  ) {
    this.name = name;
    this.type = type;
    this.unit = unit;
    this.#attributes = { ...attributes };
    this.#bounds = bounds;
    this.#buckets = Array.from({ length: bounds.length + 1 }, () => 0);
  }
  add(value: number) {
    this.#count += 1;
    this.#sum += value;
    this.#last = value;
    this.#lowest = Math.min(this.#lowest, value);
    this.#highest = Math.max(this.#highest, value);
    const found = this.#bounds.findIndex((bound) => bound >= value);
    const index = found === -1 ? this.#bounds.length : found;
    this.#buckets[index] = (this.#buckets[index] ?? 0) + 1;
  }
  /** Add samples that could not be delivered earlier. */
  absorb(earlier: Series) {
    this.#start = Math.min(this.#start, earlier.#start);
    this.#count += earlier.#count;
    this.#sum += earlier.#sum;
    this.#lowest = Math.min(this.#lowest, earlier.#lowest);
    this.#highest = Math.max(this.#highest, earlier.#highest);
    for (const [index, count] of earlier.#buckets.entries()) {
      this.#buckets[index] = (this.#buckets[index] ?? 0) + count;
    }
  }
  point(now: string): Properties {
    const point: Properties = {
      attributes: encodeAttributes(this.#attributes),
      timeUnixNano: now,
    };
    if (this.type === "gauge") {
      return { ...point, asDouble: this.#last };
    }
    point.startTimeUnixNano = nanoseconds(this.#start);
    return this.type === "count"
      ? { ...point, asDouble: this.#sum }
      : {
          ...point,
          bucketCounts: this.#buckets,
          count: this.#count,
          explicitBounds: [...this.#bounds],
          max: this.#highest,
          min: this.#lowest,
          sum: this.#sum,
        };
  }
}

/** Group series that differ only in their attributes, as OpenTelemetry expects. */
export const encodeSeries = (series: Iterable<Series>): Properties[] => {
  const now = nanoseconds(Date.now());
  const groups = Map.groupBy(series, (item) => seriesKey(item));
  return [...groups.values()].flatMap((group) => {
    const [first] = group;
    if (!first) {
      return [];
    }
    const { name, type, unit } = first;
    const dataPoints = group.map((item) => item.point(now));
    const metric: Properties = { name, ...(unit && { unit }) };
    if (type === "gauge") {
      metric.gauge = { dataPoints };
    } else if (type === "count") {
      metric.sum = { aggregationTemporality: 1, dataPoints, isMonotonic: true };
    } else {
      metric.histogram = { aggregationTemporality: 1, dataPoints };
    }
    return [metric];
  });
};
