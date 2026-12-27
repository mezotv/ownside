import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { documentVisit, observeVitals } from "@ownside/core/vitals";
import type { Metric, VitalNavigationType } from "@ownside/core/vitals";

import { describeBrowser } from "./browser.js";
import type { RouteMode } from "./navigation.js";
import {
  observeNavigation,
  pageUrl,
  routeModes,
  usesSoftNavigations,
} from "./navigation.js";
import { heapSizes, loadTimings, paintTime, serverTimings } from "./timings.js";
import type { ServerTimingOptions } from "./timings.js";
import { vitalsCollector } from "./vitals.js";
import type { CollectedVitals } from "./vitals.js";

export { routeModes } from "./navigation.js";
export type { RouteMode } from "./navigation.js";
export type { ServerTimingOptions } from "./timings.js";

/** The settings that Cloudflare writes into `data-cf-beacon`. */
export interface BeaconConfig {
  /** Send a copy of every page view to this address. */
  forward?: { url?: string };
  /** A tag that Cloudflare adds to automatically injected snippets. */
  icTag?: string;
  /** Where to send events. */
  send?: { to?: string | null };
  /** Server-Timing metrics to include. */
  serverTiming?: ServerTimingOptions;
  /** Report client-side navigation. Defaults to true. */
  spa?: boolean | number | string;
  token: string;
  /** The version of an automatically injected snippet. It sends to the site's own `/cdn-cgi/rum`. */
  version?: string;
}
export interface CloudflareWebAnalyticsOptions extends BeaconConfig {
  /** Defaults to true. Nothing is measured or sent while consent is denied. */
  consent?: boolean;
}

interface Host extends Window {
  __cfBeacon?: Partial<BeaconConfig> & { load?: string };
  /** Rocket Loader delays scripts until these settle. */
  __cfQR?: { done?: Promise<void> };
  __cfRl?: { done?: Promise<void> };
}

type NavigationType = VitalNavigationType | "routing-apis";
interface PageView {
  id: string;
  navigationType: NavigationType;
  referrer: string;
  /** Milliseconds after the document started to load. */
  time: number;
  url: string;
  usesNavigationApi: boolean;
}

export const beaconVersion = "2026.10.1";
const cloudEndpoint = "https://cloudflareinsights.com/cdn-cgi/rum";
const ownEndpoint = "/cdn-cgi/rum?";
const EventKind = { Load: 1, Vitals: 3 } as const;
const Transport = { Beacon: 1, Request: 2 } as const;

const routeMode = (spa: BeaconConfig["spa"]): RouteMode => {
  const text = String(spa ?? true);
  if (text === "false") {
    return routeModes.None;
  }
  const mode = Math.floor(Number(text));
  return (
    Object.values(routeModes).find((known) => known === mode) ??
    routeModes.Routing
  );
};

/** Remove credentials, the query and the fragment. */
const cleanUrl = (url: string) => {
  if (!URL.canParse(url)) {
    return url;
  }
  const cleaned = Object.assign(new URL(url), {
    hash: "",
    password: "",
    search: "",
    username: "",
  });
  return cleaned.href;
};

/** Report page views and Web Vitals to Cloudflare Web Analytics. */
export const createCloudflareWebAnalytics = (
  options: CloudflareWebAnalyticsOptions,
  measure: typeof observeVitals | false = observeVitals
) => {
  const { consent = true, forward, icTag, send, version } = options;
  const siteToken = options.token?.trim();
  if (!siteToken) {
    throw new TypeError("Expected a Cloudflare Web Analytics token");
  }
  const endpoint =
    send?.to ?? (version === undefined ? cloudEndpoint : ownEndpoint);
  const mode = routeMode(options.spa);
  const work = pendingWork();

  const start = (signal: AbortSignal) => {
    const browser = describeBrowser();
    const collector = vitalsCollector();
    let hasLoaded = false;
    let pageViews = 0;
    let reportedVitals = false;
    let typed = false;
    let view: PageView = {
      id: crypto.randomUUID(),
      navigationType: documentVisit().navigationType,
      referrer: document.referrer,
      time: 0,
      url: location.href,
      usesNavigationApi: false,
    };

    const post = async (url: string, body: string) => {
      await request({
        body,
        headers: { "content-type": "application/json" },
        signal,
        url,
      });
    };
    const isRoute = () =>
      ["routing-apis", "soft-navigation"].includes(view.navigationType);
    const describe = (eventType: number, url: string) => ({
      bi: Object.keys(browser).length ? browser : undefined,
      eventType,
      icTag: icTag || undefined,
      location: cleanUrl(url),
      n: pageViews > 1 ? pageViews : undefined,
      nt: view.navigationType,
      ntapi:
        view.usesNavigationApi && view.navigationType === "routing-apis"
          ? 1
          : undefined,
      pageloadId: view.id,
      referrer: view.referrer ? cleanUrl(view.referrer) : undefined,
      serverTimings: isRoute()
        ? undefined
        : serverTimings(options.serverTiming),
      siteToken,
      startTime: Math.ceil(performance.timeOrigin + view.time),
    });

    const sendVitals = (url: string) => {
      if (!measure) {
        return;
      }
      const vitals: CollectedVitals = collector.take();
      const event = {
        ...describe(EventKind.Vitals, url),
        ...vitals,
        versions: { fl: version || undefined, js: beaconVersion },
      };
      if ("sendBeacon" in navigator) {
        const body = JSON.stringify({ ...event, st: Transport.Beacon });
        tryBeacon(endpoint, new Blob([body], { type: "application/json" }));
      } else {
        const body = JSON.stringify({ ...event, st: Transport.Request });
        work.track(post(endpoint, body));
      }
    };
    const loadDetails = () => {
      const { version: timings, ...details } = loadTimings();
      return {
        ...details,
        firstContentfulPaint:
          collector.firstPaint || paintTime("first-contentful-paint"),
        firstPaint: paintTime("first-paint"),
        memory: heapSizes(),
        versions: { fl: version, js: beaconVersion, timings },
      };
    };
    const sendPageView = (url = pageUrl()) => {
      pageViews += 1;
      const body = JSON.stringify({
        versions: { fl: version, js: beaconVersion, timings: 1 },
        ...describe(EventKind.Load, url),
        ...(!isRoute() && loadDetails()),
        st: Transport.Request,
      });
      work.track(post(endpoint, body));
      if (forward?.url !== undefined) {
        work.track(post(forward.url, body));
      }
    };

    // The stability of the next page can be known just before its soft navigation is.
    const followsSoftNavigations = usesSoftNavigations(mode);
    let early: Metric | undefined;
    let enteredAt = 0;
    const collect = (metric: Metric) => {
      if (
        followsSoftNavigations &&
        metric.name === "CLS" &&
        metric.navigationStartTime > enteredAt
      ) {
        early = metric;
      } else {
        collector.add(metric);
      }
    };

    let currentUrl = pageUrl();
    const enter = (url: string, next: Partial<PageView>) => {
      sendVitals(currentUrl);
      currentUrl = url;
      view = {
        id: crypto.randomUUID(),
        navigationType: "routing-apis",
        referrer: view.url,
        time: Math.ceil(performance.now()),
        url,
        usesNavigationApi: false,
        ...next,
      };
      sendPageView(url);
    };

    const vitals =
      measure &&
      measure(
        (metric) => {
          if (!typed) {
            typed = true;
            view.navigationType = metric.navigationType;
          }
          collect(metric);
        },
        {
          reportAllChanges: ["CLS", "LCP"],
          softNavigations: ["CLS", "INP", "LCP"],
        }
      );
    if (vitals) {
      signal.addEventListener("abort", vitals.dispose);
    }
    document.addEventListener(
      "visibilitychange",
      () => {
        if (
          document.visibilityState === "hidden" &&
          hasLoaded &&
          !reportedVitals
        ) {
          reportedVitals = true;
          sendVitals(pageUrl());
        }
      },
      { signal }
    );

    const begin = async () => {
      const { __cfQR, __cfRl }: Host = window;
      const delayed = __cfRl?.done ?? __cfQR?.done;
      if (delayed) {
        hasLoaded = true;
        await delayed;
      }
      if (!signal.aborted) {
        sendPageView();
        hasLoaded = true;
      }
    };
    if (document.readyState === "complete") {
      begin();
    } else {
      window.addEventListener("load", () => later(signal, 0, begin), {
        signal,
      });
    }
    observeNavigation(signal, mode, {
      onLeave() {
        sendVitals(currentUrl);
        reportedVitals = true;
      },
      onRoute: (url, usesNavigationApi) => enter(url, { usesNavigationApi }),
      onSoftNavigation(url, startTime) {
        enter(url, { navigationType: "soft-navigation", time: startTime });
        enteredAt = startTime;
        if (early) {
          collect(early);
          early = undefined;
        }
      },
    });
  };

  const gate = consentGate(start);
  gate.consent(consent);
  return {
    consent: gate.consent,
    dispose: gate.dispose,
    /** Wait for page views in progress. Web Vitals use beacons, which need no wait. */
    flush: work.settled,
  };
};
export type CloudflareWebAnalyticsClient = ReturnType<
  typeof createCloudflareWebAnalytics
>;

const registry = createRegistry<Host, CloudflareWebAnalyticsClient>();

/** Start the beacon and publish its settings as `window.__cfBeacon`, which wins over the options. */
export const installCloudflareWebAnalytics = (
  options: CloudflareWebAnalyticsOptions,
  measure?: typeof observeVitals
) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.__cfBeacon?.load === "single") {
      throw new Error("Cloudflare Web Analytics is already installed");
    }
    const { consent, ...config } = options;
    const settings = { load: "single", ...config, ...host.__cfBeacon };
    const client = createCloudflareWebAnalytics(
      { ...settings, ...(consent !== undefined && { consent }) },
      measure
    );
    const restore = exposeGlobal(host, "__cfBeacon", settings);
    return {
      ...client,
      dispose() {
        client.dispose();
        restore();
      },
    };
  });
};
