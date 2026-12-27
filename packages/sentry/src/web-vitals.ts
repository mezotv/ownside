import { supportsSoftNavigations } from "@ownside/core/vitals";
import type { Metric, MetricName, MetricOf } from "@ownside/core/vitals";

import type { Client } from "./client.js";
import { timeOrigin } from "./clock.js";
import { describeElement } from "./elements.js";
import { InteractionMemory } from "./interactions.js";
import { addMeasurement } from "./measurement.js";
import { names } from "./names.js";
import type { Integration } from "./options.js";
import { supportsEntries, watchEntries } from "./performance-entries.js";
import type { Span } from "./quiet-span.js";
import { SoftNavigations } from "./soft-navigations.js";
import {
  isValidPaint,
  sendInteraction,
  sendLargestPaint,
  sendLayoutShift,
} from "./vital-spans.js";

export interface WebVitalsOptions {
  ignore?: ("cls" | "inp" | "lcp")[];
  /** Report vitals for navigations inside the page, where the browser detects them. */
  softNavigations?: boolean;
  /** Report vitals again when the page returns from the back-forward cache. */
  bfcacheNavigations?: boolean;
}

interface NavigationTiming extends PerformanceNavigationTiming {
  readonly activationStart?: number;
}
const navigationTiming = (): NavigationTiming | undefined => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming ? entry : undefined;
};
const isBfcache = ({ navigationType }: Metric) =>
  navigationType === "back-forward-cache";

/** Collect the values that belong on the page load span itself. */
class PageloadVitals {
  readonly #client: Client;
  #paint: number | undefined;
  #paintUsable = true;
  #firstContent: number | undefined;
  #firstByte: number | undefined;
  #type: string | undefined;
  #largest: MetricOf<"LCP"> | undefined;
  #shift: MetricOf<"CLS"> | undefined;

  constructor(client: Client) {
    this.#client = client;
    const hidden = performance
      .getEntriesByType("visibility-state")
      .find(({ name }) => name === "hidden");
    let hiddenAt =
      hidden?.startTime ?? (document.hidden ? 0 : Number.POSITIVE_INFINITY);
    document.addEventListener(
      "visibilitychange",
      ({ timeStamp }) => {
        hiddenAt = document.hidden ? Math.min(hiddenAt, timeStamp) : hiddenAt;
      },
      { capture: true, signal: client.hub.signal }
    );
    watchEntries(client.hub, "paint", (entries) => {
      for (const { name, startTime } of entries) {
        if (
          name === "first-paint" &&
          startTime < hiddenAt &&
          this.#paintUsable
        ) {
          this.#paint = startTime;
        }
      }
    });
  }
  add(metric: Metric) {
    if (metric.name === "TTFB") {
      this.#type = metric.navigationType;
      this.#firstByte = metric.entries.length > 0 ? metric.value : undefined;
    } else if (metric.name === "FCP") {
      this.#type = metric.navigationType;
      this.#firstContent = metric.value;
    } else if (metric.name === "CLS" && metric.entries.length > 0) {
      this.#shift = metric;
    } else if (
      metric.name === "LCP" &&
      metric.entries.length > 0 &&
      isValidPaint(metric.value)
    ) {
      this.#largest = metric;
    }
  }
  finish(span: Span) {
    this.#paintUsable = false;
    const entry = navigationTiming();
    const activation = entry?.activationStart ?? 0;
    const values = {
      cls: this.#shift?.value,
      fcp: this.#firstContent,
      fp:
        this.#paint === undefined
          ? undefined
          : Math.max(this.#paint - activation, 0),
      lcp: this.#largest?.value,
      ttfb: this.#firstByte,
    };
    const requestTime =
      entry && entry.requestStart <= entry.responseStart
        ? entry.responseStart - entry.requestStart
        : undefined;
    if (this.#type) {
      span.setAttribute(names.navigationType, this.#type);
    }
    if (this.#client.streaming) {
      span.setAttributes({
        "browser.performance.navigation.activation_start": activation,
        "browser.performance.time_origin": timeOrigin() / 1000,
        "browser.web_vital.fcp.value": values.fcp,
        "browser.web_vital.fp.value": values.fp,
        "browser.web_vital.ttfb.request_time": requestTime,
        "browser.web_vital.ttfb.value": values.ttfb,
      });
      return;
    }
    const timed = { ...values, "ttfb.requestTime": requestTime };
    for (const [name, value] of Object.entries(timed)) {
      if (value !== undefined) {
        addMeasurement(span, name, value, name === "cls" ? "" : "millisecond");
      }
    }
    span.setAttributes({
      "performance.activationStart": activation,
      "performance.timeOrigin": timeOrigin() / 1000,
    });
    this.#describeElements(span);
  }
  #describeElements(span: Span) {
    const paint = this.#largest?.entries.at(-1);
    if (paint) {
      span.setAttributes({
        "lcp.element": paint.element
          ? describeElement(paint.element)
          : undefined,
        "lcp.id": paint.id || undefined,
        "lcp.loadTime": paint.loadTime,
        "lcp.renderTime": paint.renderTime,
        "lcp.size": paint.size,
        "lcp.url": paint.url ? paint.url.trim().slice(0, 200) : undefined,
      });
    }
    for (const [index, source] of (
      this.#shift?.entries.at(-1)?.sources ?? []
    ).entries()) {
      span.setAttribute(
        `cls.source.${index + 1}`,
        describeElement(source.node)
      );
    }
  }
}

/** Run once when the page is hidden or the visitor moves to another route. */
const whenPageEnds = (client: Client, report: () => void) => {
  let reported = false;
  const once = () => {
    if (!reported) {
      reported = true;
      report();
    }
  };
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        once();
      }
    },
    { capture: true, signal: client.hub.signal }
  );
  client.on("beforeStartNavigationSpan", (_options, info) => {
    if (!info.isRedirect) {
      once();
    }
  });
};

/** Measure how fast the page loads, settles and responds. */
export const webVitalsIntegration = (
  options: WebVitalsOptions = {}
): Integration => {
  const {
    bfcacheNavigations = true,
    ignore = [],
    softNavigations = true,
  } = options;
  let memory: InteractionMemory | undefined;
  const measures = (name: "cls" | "inp" | "lcp") => !ignore.includes(name);
  const setup = (client: Client) => {
    const { hub, streaming } = client;
    const soft = softNavigations && streaming && supportsSoftNavigations();
    const bfcache = bfcacheNavigations && streaming;
    const perNavigation = soft || bfcache;
    const navigations = soft ? new SoftNavigations(client) : undefined;
    const pageload = new PageloadVitals(client);
    let pageloadSpan: Span | undefined;
    let bfcacheSpan: Span | undefined;
    const open = new WeakSet<Span>();

    const send = (metric: Metric, parent?: Span) => {
      if (metric.name === "LCP") {
        sendLargestPaint(client, metric, parent);
      } else if (metric.name === "CLS") {
        sendLayoutShift(client, metric, parent);
      } else if (metric.name === "INP") {
        sendInteraction(client, metric, parent, memory);
      }
    };
    const route = (metric: Metric) => {
      if (metric.navigationType === "soft-navigation") {
        const parent = navigations?.spanFor(metric);
        if (parent) {
          send(metric, parent);
        }
      } else {
        send(metric, isBfcache(metric) ? bfcacheSpan : pageloadSpan);
      }
    };
    const observe = (
      metrics: MetricName[],
      handler: (metric: Metric) => void,
      everyChange: boolean
    ) => {
      const observer = hub.measureVitals(
        (metric) => {
          if (bfcache || !isBfcache(metric)) {
            handler(metric);
          }
        },
        { metrics, reportAllChanges: everyChange, softNavigations: soft }
      );
      hub.onDispose(() => observer.dispose());
      return observer;
    };

    const paints: MetricName[] = [
      ...(measures("cls") && supportsEntries("layout-shift")
        ? (["CLS"] as const)
        : []),
      ...(measures("lcp") && supportsEntries("largest-contentful-paint")
        ? (["LCP"] as const)
        : []),
    ];
    const loads = hub.measureVitals(
      (metric) => {
        if (!isBfcache(metric) || bfcache) {
          pageload.add(metric);
        }
      },
      { metrics: ["FCP", "TTFB"] }
    );
    hub.onDispose(() => loads.dispose());
    // Streamed vitals are spans of their own.
    let finishPaints: (() => void) | undefined;
    if (perNavigation) {
      // Layout shifts count from the first paint on, so their report comes last.
      const order: MetricName[] = ["LCP", "INP", "CLS"];
      for (const name of order) {
        if (name === "INP" ? measures("inp") : paints.includes(name)) {
          // A shared observer can replay this visit before BrowserTracing starts its span.
          let subscribing = true;
          observe(
            [name],
            (metric) => {
              if (subscribing) {
                queueMicrotask(() => {
                  if (!hub.signal.aborted && hub.client === client) {
                    route(metric);
                  }
                });
              } else {
                route(metric);
              }
            },
            false
          );
          subscribing = false;
        }
      }
    } else if (streaming) {
      const latest = new Map<MetricName, Metric>();
      const observer = observe(
        paints,
        (metric) => {
          if (metric.entries.length > 0) {
            latest.set(metric.name, metric);
          }
        },
        true
      );
      whenPageEnds(client, () => {
        observer.finalize();
        observer.dispose();
        for (const metric of latest.values()) {
          send(metric, pageloadSpan);
        }
      });
    } else {
      const observer = observe(paints, (metric) => pageload.add(metric), true);
      finishPaints = () => {
        observer.finalize();
        observer.dispose();
      };
    }
    if (measures("inp") && !perNavigation) {
      observe(["INP"], (metric) => send(metric), false);
    }

    client.on("afterStartPageLoadSpan", (span) => {
      client.hasVitalPageLoad = true;
      pageloadSpan = span;
      open.add(span);
    });
    client.on("spanStart", (span) => {
      const { attributes } = span.getSpanJSON();
      if (
        attributes[names.op] === "navigation" &&
        attributes[names.navigationType] === "back-forward-cache"
      ) {
        bfcacheSpan = span;
      }
    });
    client.on("spanEnd", (span) => {
      if (open.delete(span)) {
        finishPaints?.();
        pageload.finish(span);
      }
    });
  };
  return {
    afterAllSetup(client) {
      if (measures("inp")) {
        memory = new InteractionMemory(client);
      }
    },
    name: "WebVitals",
    setup,
  };
};
