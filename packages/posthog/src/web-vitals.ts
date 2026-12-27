import { later } from "@ownside/core/client";
import type { Metric, VitalsClient } from "@ownside/core/vitals";

import type { Feature, Host } from "./host.js";
import type { PerformanceOptions } from "./options.js";
import { maskUrl, withoutHash } from "./urls.js";
import { isRecord, isText, textsOf } from "./values.js";
import type { Properties, Value } from "./values.js";

export type VitalMetric = "CLS" | "FCP" | "INP" | "LCP";
const allMetrics: readonly VitalMetric[] = ["CLS", "FCP", "INP", "LCP"];
const defaultAttribution: readonly VitalMetric[] = ["INP", "LCP"];
const enabledKey = "$web_vitals_enabled_server_side";
const allowedKey = "$web_vitals_allowed_metrics";
const maxValue = 15 * 60 * 1000;
/** Attribution details that PostHog stores. The others can hold page elements. */
const attributionFields = new Set([
  "elementRenderDelay",
  "firstByteToFCP",
  "inputDelay",
  "interactionTarget",
  "interactionType",
  "largestShiftTarget",
  "largestShiftTime",
  "largestShiftValue",
  "loadState",
  "presentationDelay",
  "processingDuration",
  "resourceLoadDelay",
  "resourceLoadDuration",
  "target",
  "timeToFirstByte",
  "url",
]);

interface Batch {
  key: string;
  metrics: Properties[];
  url: string;
}

/** Group web vitals by page view, and send them as one event. */
export class WebVitals implements Feature {
  readonly #host: Host;
  #allowed: readonly VitalMetric[] = allMetrics;
  #enabled = false;
  #batch: Batch | undefined;
  #cancel: (() => void) | undefined;
  #client: VitalsClient | undefined;
  #loading: Promise<void> | undefined;
  #generation = 0;
  #controller: AbortController | undefined;

  constructor(host: Host) {
    this.#host = host;
  }
  get #given() {
    return this.#host.config.capture_performance;
  }
  get #options(): PerformanceOptions {
    const given = this.#given;
    return given === true || given === false || !given ? {} : given;
  }
  get #metrics() {
    return this.#options.web_vitals_allowed_metrics ?? this.#allowed;
  }
  get #attributed(): readonly VitalMetric[] {
    const { web_vitals_attribution: given } = this.#options;
    if (Array.isArray(given)) {
      return given;
    }
    if (given === undefined) {
      return defaultAttribution;
    }
    return given ? allMetrics : [];
  }
  get enabled() {
    if (!["http:", "https:"].includes(location.protocol)) {
      return false;
    }
    const given = this.#given;
    return (
      (given === true || given === false ? given : given?.web_vitals) ??
      this.#enabled
    );
  }

  start() {
    const { persistence } = this.#host;
    this.#enabled = Boolean(persistence.get(enabledKey));
    this.#allow(persistence.get(allowedKey));
    this.#observe();
  }
  onOptions() {
    if (this.enabled) {
      this.#observe();
    } else {
      this.discard();
    }
  }
  onSettings(settings: Properties | undefined) {
    if (!settings || !("capturePerformance" in settings)) {
      return;
    }
    const { capturePerformance: given } = settings;
    const options = isRecord(given) ? given : {};
    this.#enabled = Boolean(options.web_vitals);
    this.#host.persistence.register({
      [allowedKey]: options.web_vitals_allowed_metrics,
      [enabledKey]: this.#enabled,
    });
    this.#allow(options.web_vitals_allowed_metrics);
    this.#observe();
  }
  discard() {
    this.#generation += 1;
    this.#loading = undefined;
    this.#cancel?.();
    this.#cancel = undefined;
    this.#batch = undefined;
  }
  dispose() {
    this.discard();
    this.#client?.dispose();
    this.#client = undefined;
    this.#controller?.abort();
  }
  #allow(names: Value) {
    const allowed = textsOf(names);
    this.#allowed = Array.isArray(names)
      ? allMetrics.filter((name) => allowed.includes(name))
      : allMetrics;
  }

  #observe() {
    if (this.#client || this.#loading || !this.enabled) {
      return;
    }
    if (this.#options.measureVitals) {
      this.#subscribe(this.#options.measureVitals);
      return;
    }
    this.#loading = this.#loadVitals(this.#generation);
  }
  async #loadVitals(generation: number) {
    try {
      const { observeVitals } = await import("@ownside/core/vitals");
      if (generation !== this.#generation) {
        return;
      }
      this.#loading = undefined;
      if (this.#host.signal.aborted || !this.enabled) {
        return;
      }
      this.#subscribe(observeVitals);
    } catch (error) {
      if (generation !== this.#generation) {
        return;
      }
      this.#loading = undefined;
      this.#host.log.error("Could not load web vitals.", String(error));
    }
  }
  #subscribe(measure: NonNullable<PerformanceOptions["measureVitals"]>) {
    this.#client = measure((metric) => this.#add(metric), {
      metrics: this.#metrics,
      softNavigations: this.#options.__preview_web_vitals_soft_navs ?? false,
    });
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    // The observer reports final values in the capture phase of these events.
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.#flush(true);
        }
      },
      { signal }
    );
    window.addEventListener("pagehide", () => this.#flush(true), { signal });
  }
  #cleanUrl(url: string) {
    const { config } = this.#host;
    return maskUrl(
      config.disable_capture_url_hashes ? withoutHash(url) : url,
      config
    );
  }
  get #limit() {
    const given = this.#options.__web_vitals_max_value ?? maxValue;
    return given > 0 && given <= 60_000 ? maxValue : given;
  }

  #add(metric: Metric) {
    if (metric.name === "TTFB" || !this.enabled) {
      return;
    }
    const {
      attribution,
      entries: _entries,
      entry: _entry,
      ...values
    } = {
      entry: undefined,
      ...metric,
    };
    if (this.#limit && metric.value >= this.#limit) {
      this.#host.log.error("A web vital was ignored because it is too large.");
      return;
    }
    const url = this.#cleanUrl(metric.navigationURL ?? location.href);
    const key = `navigation:${metric.navigationId}`;
    if (this.#batch?.key !== key) {
      this.#flush();
      this.#batch = { key, metrics: [], url };
      this.#cancel = later(
        this.#host.signal,
        this.#options.web_vitals_delayed_flush_ms || 5000,
        () => this.#flush()
      );
    }
    const session = this.#host.session?.check(true);
    const record: Properties = {
      ...values,
      $current_url: url,
      timestamp: Date.now(),
    };
    if (metric.navigationURL) {
      record.navigationURL = url;
    }
    if (this.#attributed.includes(metric.name)) {
      record.attribution = this.#describe(attribution);
    }
    if (session) {
      record.$session_id = session.sessionId;
      record.$window_id = session.windowId;
    }
    this.#batch.metrics.push(record);
    if (this.#batch.metrics.length === this.#metrics.length) {
      this.#flush();
    }
  }
  #describe(attribution: Metric["attribution"]) {
    const details: Properties = {};
    const entries: [string, Value][] = Object.entries(attribution);
    for (const [name, value] of entries) {
      if (attributionFields.has(name) && value !== undefined) {
        details[name] =
          name === "url" && isText(value) ? this.#cleanUrl(value) : value;
      }
    }
    return details;
  }

  #flush(leaving = false) {
    const batch = this.#batch;
    this.discard();
    if (!batch) {
      return;
    }
    const properties: Properties = { $current_url: batch.url };
    for (const metric of batch.metrics) {
      const name = String(metric.name);
      properties[`$web_vitals_${name}_event`] = metric;
      properties[`$web_vitals_${name}_value`] = metric.value;
    }
    this.#host.capture(
      "$web_vitals",
      properties,
      leaving ? { transport: "sendBeacon" } : undefined
    );
  }
}
