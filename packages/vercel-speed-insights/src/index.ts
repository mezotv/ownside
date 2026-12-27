import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { tryBeacon } from "@ownside/core/transport";
import { observeVitals } from "@ownside/core/vitals";
import type { Metric } from "@ownside/core/vitals";

import { applyBeforeSend, connectionSpeed, describeMetric } from "./payload.js";
import type { BeforeSend, ReportedMetric, Sample } from "./payload.js";
import { elementRoute, memoryRoute, trackRoutes } from "./routes.js";
import type { PageRoute } from "./routes.js";

export type { BeforeSend, SpeedInsightsEvent } from "./payload.js";
export type { PageRoute } from "./routes.js";

export interface SpeedInsightsOptions extends PageRoute {
  /** Edit or drop each metric before it is sent. */
  beforeSend?: BeforeSend;
  /** Defaults to true. Nothing is measured or sent while consent is denied. */
  consent?: boolean;
  /** Log payloads to the console instead of sending them. */
  debug?: boolean;
  /** The project's DSN, for sites that are not hosted on Vercel. */
  dsn?: string;
  /** An existing script tag. Its data attributes provide any option that is not set here. */
  element?: HTMLElement;
  /** Where to send metrics. Overrides the DSN and the site's own endpoint. */
  endpoint?: string;
  /** The share of page loads to measure, from 0 to 1. Defaults to 1. */
  sampleRate?: number;
  sdkName?: string;
  sdkVersion?: string;
  /** Measure client-side navigations in browsers that detect them. Defaults to true. */
  softNavigations?: boolean;
}

export const scriptVersion = "0.1.3";
const batchDelay = 30_000;
const ownEndpoint = "/_vercel/speed-insights/vitals";

const readElement = ({ dataset }: HTMLElement): SpeedInsightsOptions => {
  const options: SpeedInsightsOptions = {
    softNavigations: dataset.softNavs !== "false",
  };
  if (dataset.dsn) {
    options.dsn = dataset.dsn;
  }
  if (dataset.endpoint) {
    options.endpoint = dataset.endpoint;
  }
  if (dataset.sampleRate !== undefined) {
    options.sampleRate = Number(dataset.sampleRate);
  }
  if (dataset.sdkn !== undefined) {
    options.sdkName = dataset.sdkn;
  }
  if (dataset.sdkv !== undefined) {
    options.sdkVersion = dataset.sdkv;
  }
  return options;
};

const endpointFor = ({ dsn, endpoint }: SpeedInsightsOptions) => {
  if (endpoint) {
    return endpoint;
  }
  return dsn
    ? `https://vitals.vercel-insights.com/v2/vitals?dsn=${encodeURIComponent(dsn)}&ve=production`
    : ownEndpoint;
};

const post = async (endpoint: string, text: string) => {
  const body = new Blob([text], { type: "text/plain" });
  if (!("keepalive" in Request.prototype)) {
    tryBeacon(endpoint, body);
    return;
  }
  try {
    await fetch(endpoint, {
      body,
      keepalive: true,
      method: "POST",
      mode: "no-cors",
    });
  } catch {
    // Metrics are not retried, because a late report would describe an old page.
  }
};

const isBot = () =>
  navigator.webdriver || navigator.userAgent.includes("Headless");

/** Measure Web Vitals and report them to Vercel Speed Insights. */
export const createVercelSpeedInsights = (
  input: SpeedInsightsOptions = {},
  measure: typeof observeVitals = observeVitals
) => {
  const { element } = input;
  const options = element ? { ...readElement(element), ...input } : input;
  const { sampleRate = 1, softNavigations = true } = options;
  if (!(sampleRate >= 0 && sampleRate <= 1)) {
    throw new TypeError("Expected a sample rate from 0 to 1");
  }
  const endpoint = endpointFor(options);
  const source = element
    ? elementRoute(element)
    : memoryRoute({ path: options.path, route: options.route });
  // Decide once, so that consent changes cannot raise the share of measured pages.
  const measured =
    (options.debug || !isBot()) &&
    (sampleRate === 1 || Math.random() <= sampleRate);
  const work = pendingWork();
  let { beforeSend } = options;
  let sendNow: (() => void) | undefined;

  const deliver = (metrics: readonly ReportedMetric[]) => {
    if (!metrics.length) {
      return;
    }
    const payload = {
      metrics,
      scriptVersion,
      sdkName: options.sdkName,
      sdkVersion: options.sdkVersion,
      speed: connectionSpeed(),
    };
    if (options.debug) {
      console.log("[Vercel Speed Insights] [vitals]", payload, endpoint);
    } else {
      work.track(post(endpoint, JSON.stringify(payload)));
    }
  };

  const start = (signal: AbortSignal) => {
    if (!measured) {
      return;
    }
    const routes = trackRoutes(source, signal);
    let samples: Sample[] = [];
    let cancel: (() => void) | undefined;
    const flush = () => {
      cancel?.();
      cancel = undefined;
      const metrics = samples.flatMap((sample) => {
        const page = sample.page ?? routes.resolve(sample.url);
        return applyBeforeSend(describeMetric(sample, page), beforeSend) ?? [];
      });
      samples = [];
      routes.release();
      deliver(metrics);
    };
    const loaded = ({ navigationId, navigationType }: Metric) =>
      ["FCP", "TTFB"].every((name) =>
        samples.some(
          ({ metric }) =>
            metric.name === name &&
            metric.navigationId === navigationId &&
            metric.navigationType === navigationType
        )
      );
    const collect = (metric: Metric) => {
      const url = (softNavigations && metric.navigationURL) || location.href;
      const sample: Sample = { metric, url };
      if (!softNavigations) {
        sample.page = source.read();
      }
      routes.retain(url);
      samples.push(sample);
      if (["FCP", "TTFB"].includes(metric.name) && loaded(metric)) {
        flush();
      } else {
        cancel ??= later(
          signal,
          document.visibilityState === "hidden" ? 0 : batchDelay,
          flush
        );
      }
    };
    const vitals = measure(collect, {
      softNavigations: softNavigations && ["CLS", "FCP", "INP", "LCP"],
    });
    window.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          flush();
        }
      },
      { signal }
    );
    window.addEventListener("pagehide", flush, { signal });
    sendNow = flush;
    signal.addEventListener("abort", () => {
      vitals.dispose();
      samples = [];
      sendNow = undefined;
    });
  };

  const gate = consentGate(start);
  gate.consent(options.consent ?? true);
  return {
    consent: gate.consent,
    dispose: gate.dispose,
    /** Send the collected metrics now and wait for the requests to finish. */
    async flush() {
      sendNow?.();
      await work.settled();
    },
    /** Replace the handler that edits or drops metrics. */
    setBeforeSend(handler: BeforeSend | undefined) {
      beforeSend = handler;
    },
    /** Update the route after a client-side navigation. */
    setRoute: (route: PageRoute) => source.write(route),
  };
};
export type SpeedInsightsClient = ReturnType<typeof createVercelSpeedInsights>;

export type SpeedInsightsCommand = [action: "beforeSend", handler: BeforeSend];
type SpeedInsightsFunction = (...command: SpeedInsightsCommand) => void;
interface Host extends Window {
  si?: SpeedInsightsFunction;
  sil?: boolean;
  siq?: SpeedInsightsCommand[];
}
const registry = createRegistry<Host, SpeedInsightsClient>();

/** Take over `window.si` and run the commands that the page already queued. */
export const installVercelSpeedInsights = (
  options?: SpeedInsightsOptions,
  measure?: typeof observeVitals
) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.sil) {
      throw new Error("Vercel Speed Insights is already installed");
    }
    const client = createVercelSpeedInsights(options, measure);
    const run: SpeedInsightsFunction = (action, handler) => {
      if (action === "beforeSend") {
        client.setBeforeSend(handler);
      }
    };
    const restore = [
      exposeGlobal(host, "sil", true),
      exposeGlobal(host, "si", run),
    ];
    for (const command of host.siq?.splice(0) ?? []) {
      run(...command);
    }
    return {
      ...client,
      dispose() {
        client.dispose();
        for (const undo of restore) {
          undo();
        }
      },
    };
  });
};
