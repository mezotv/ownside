import type { Feature, Host } from "./host.js";
import {
  areBounds,
  defaultBounds,
  encodeSeries,
  Series,
  seriesKey,
} from "./metric-series.js";
import type { MetricSample } from "./metric-series.js";
import { observeRequests } from "./network-metrics.js";
import type { MetricsOptions } from "./options.js";
import { describeService, outcomeOf, retryWait } from "./otlp.js";
import { libraryProperties } from "./page-properties.js";
import { withQuery } from "./queries.js";
import type { PageRequest } from "./requests.js";
import { isText } from "./values.js";
import type { Properties } from "./values.js";

export type MetricDetails = Pick<
  MetricSample,
  "attributes" | "bounds" | "unit"
>;
const none: MetricsOptions = {};
const kinds = new Set(["count", "gauge", "histogram"]);

const problemWith = ({ bounds, name, type, value }: MetricSample) => {
  if (!name || !isText(name)) {
    return "it has no name";
  }
  if (!Number.isFinite(value)) {
    return "its value is not a finite number";
  }
  if (!kinds.has(type)) {
    return "its type is unknown";
  }
  if (type === "count" && value < 0) {
    return "a count cannot go down";
  }
  return type === "histogram" && bounds !== undefined && !areBounds(bounds)
    ? "its bounds are not ascending numbers"
    : undefined;
};

/** Count, measure and time things, and send sums instead of single samples. */
export class Metrics implements Feature {
  readonly #host: Host;
  #options: MetricsOptions = none;
  #series = new Map<string, Series>();
  /** The first bounds of a histogram stay in use for all its samples. */
  readonly #bounds = new Map<string, readonly number[]>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #failures = 0;
  #sending = false;
  #again = false;
  #warnedFull = false;
  #generation = 0;
  #stopRequests: (() => void) | undefined;

  constructor(host: Host) {
    this.#host = host;
  }

  start() {
    this.onOptions();
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.flush();
        }
      },
      { signal: this.#host.signal }
    );
  }
  onOptions() {
    const { metrics = none } = this.#host.config;
    if (metrics !== this.#options) {
      this.discard();
      this.#options = metrics;
    }
    if (metrics.network) {
      this.#stopRequests ??= observeRequests(this.#host, this);
    } else {
      this.#stopRequests?.();
      this.#stopRequests = undefined;
    }
  }

  count(name: string, value = 1, details: MetricDetails = {}) {
    this.#record({ ...details, name, type: "count", value });
  }
  gauge(name: string, value: number, details: MetricDetails = {}) {
    this.#record({ ...details, name, type: "gauge", value });
  }
  histogram(name: string, value: number, details: MetricDetails = {}) {
    this.#record({ ...details, name, type: "histogram", value });
  }

  #filter(given: MetricSample) {
    const { beforeSend } = this.#options;
    let sample: MetricSample | null = given;
    try {
      for (const filter of beforeSend ? [beforeSend].flat() : []) {
        sample &&= filter(sample);
      }
    } catch (error) {
      this.#host.log.error("A metric filter failed", String(error));
      return null;
    }
    return sample;
  }
  get #mostSeries() {
    return this.#options.maxSeriesPerFlush ?? 1000;
  }
  #boundsFor(sample: MetricSample) {
    const key = seriesKey(sample);
    const known = this.#bounds.get(key);
    if (known) {
      return known;
    }
    if (this.#bounds.size >= this.#mostSeries) {
      return sample.bounds ? undefined : defaultBounds;
    }
    const bounds = sample.bounds ? [...sample.bounds] : defaultBounds;
    this.#bounds.set(key, bounds);
    return bounds;
  }
  #record(given: MetricSample) {
    if (!this.#host.capturing) {
      return;
    }
    const sample = this.#filter(given);
    if (!sample) {
      return;
    }
    const problem = problemWith(sample);
    if (problem) {
      this.#host.log.warn(
        `"${sample.name}" was not recorded because ${problem}.`
      );
      return;
    }
    const key = seriesKey(sample, sample.attributes);
    let series = this.#series.get(key);
    if (!series) {
      if (this.#isFull()) {
        return;
      }
      const bounds =
        sample.type === "histogram" ? this.#boundsFor(sample) : defaultBounds;
      if (!bounds) {
        return;
      }
      series = new Series(sample, bounds);
      this.#series.set(key, series);
    }
    series.add(sample.value);
    this.#schedule();
  }
  #isFull() {
    if (this.#series.size < this.#mostSeries) {
      return false;
    }
    if (!this.#warnedFull) {
      this.#warnedFull = true;
      this.#host.log.warn(
        "New metrics are dropped until the next delivery. Use fewer attribute values."
      );
    }
    return true;
  }
  #schedule() {
    this.#timer ??= setTimeout(
      () => {
        this.#timer = undefined;
        this.flush();
      },
      retryWait(this.#options.flushIntervalMs ?? 10_000, this.#failures)
    );
  }
  #stopTimer() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #take() {
    const taken = this.#series;
    this.#series = new Map();
    this.#warnedFull = false;
    return taken;
  }
  #request(series: ReadonlyMap<string, Series>): PageRequest {
    const { config, router } = this.#host;
    const library = {
      name: libraryProperties.$lib,
      version: libraryProperties.$lib_version,
    };
    const data: Properties = {
      resourceMetrics: [
        {
          resource: describeService(this.#options, library),
          scopeMetrics: [
            { metrics: encodeSeries(series.values()), scope: library },
          ],
        },
      ],
    };
    return {
      batchKey: "metrics",
      compression: "best",
      data,
      instant: document.visibilityState === "hidden",
      method: "POST",
      url: withQuery(router.url("api", "/i/v1/metrics"), {
        token: config.token,
      }),
    };
  }
  flush() {
    if (this.#sending) {
      this.#again = true;
      return;
    }
    this.#stopTimer();
    if (this.#series.size === 0) {
      return;
    }
    const sent = this.#take();
    const generation = this.#generation;
    this.#sending = true;
    this.#host.send({
      ...this.#request(sent),
      callback: ({ statusCode }) => {
        if (generation === this.#generation) {
          this.#sending = false;
          this.#settle(statusCode, sent);
        }
      },
      callbackOnDrop: true,
    });
  }
  #settle(status: number, sent: ReadonlyMap<string, Series>) {
    const again = this.#again;
    this.#again = false;
    const outcome = outcomeOf(status);
    if (outcome === "retry") {
      this.#failures += 1;
      this.#restore(sent);
      this.#stopTimer();
      this.#schedule();
      return;
    }
    this.#failures = 0;
    if (outcome !== "accepted") {
      this.#host.log.error("PostHog refused metrics with status", status);
    }
    if (again) {
      this.flush();
    }
  }
  /** Keep what could not be sent, and add what arrived meanwhile. */
  #restore(sent: ReadonlyMap<string, Series>) {
    for (const [key, earlier] of sent) {
      const current = this.#series.get(key);
      if (current) {
        current.absorb(earlier);
      } else if (!this.#isFull()) {
        this.#series.set(key, earlier);
      }
    }
  }

  onUnload() {
    const series = this.#take();
    this.#stopTimer();
    if (series.size > 0) {
      this.#host.send({ ...this.#request(series), transport: "sendBeacon" });
    }
  }
  onReset() {
    this.discard();
  }
  discard() {
    this.#generation += 1;
    this.#stopTimer();
    this.#series.clear();
    this.#bounds.clear();
    this.#failures = 0;
    this.#sending = false;
    this.#again = false;
  }
  dispose() {
    this.discard();
    this.#stopRequests?.();
    this.#stopRequests = undefined;
  }
}
