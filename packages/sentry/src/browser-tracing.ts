import type { Client, NavigationInfo } from "./client.js";
import { hexId, spanId, timeOrigin, wallSeconds } from "./clock.js";
import type { HttpRequestInfo } from "./events.js";
import { startIdleSpan } from "./idle.js";
import { watchErrors, watchRejections } from "./instrument-errors.js";
import { watchHistory } from "./instrument-history.js";
import { names, nameSource } from "./names.js";
import type { Integration } from "./options.js";
import { pageHeaders } from "./page-context.js";
import { warn } from "./patch.js";
import { PagePerformance, trackBlocking } from "./performance-spans.js";
import { linkTraces } from "./previous-trace.js";
import type { LinkMode } from "./previous-trace.js";
import type { Span } from "./quiet-span.js";
import { traceRequests } from "./requests.js";
import type { RequestOptions } from "./requests.js";
import { continuePropagation } from "./trace.js";
import type { SpanOptions } from "./tracer.js";
import { filterUrl, parseAddress } from "./urls.js";
import { webVitalsIntegration } from "./web-vitals.js";
import type { WebVitalsOptions } from "./web-vitals.js";

export interface BrowserTracingOptions extends RequestOptions {
  /** Finish a route span this long after its last child, in milliseconds. */
  idleTimeout?: number;
  finalTimeout?: number;
  childSpanTimeout?: number;
  instrumentPageLoad?: boolean;
  instrumentNavigation?: boolean;
  instrumentBfcacheRestore?: boolean;
  /** Cancel the active span when the page is hidden. */
  markBackgroundSpan?: boolean;
  enableLongTask?: boolean;
  enableLongAnimationFrame?: boolean;
  enableInp?: boolean;
  webVitals?: WebVitalsOptions;
  /** Resource kinds to leave out, such as `resource.css`. */
  ignoreResourceSpans?: string[];
  detectRedirects?: boolean;
  linkPreviousTrace?: LinkMode;
  consistentTraceSampling?: boolean;
  /** Keep the page load open until reportPageLoaded is called. */
  enableReportPageLoaded?: boolean;
  beforeStartSpan?: (options: SpanOptions) => SpanOptions;
}

const pageloadName = "Pageload";
const navigationName = "Navigation";
const redirectWindow = 1.5;
const bots =
  /Googlebot|Google-InspectionTool|Storebot-Google|Bingbot|Slurp|DuckDuckBot|Baiduspider|YandexBot|Facebot|facebookexternalhit|LinkedInBot|Twitterbot|Applebot/iu;
export const isBotUserAgent = () => bots.test(navigator.userAgent);

const activeRoutes = new WeakMap<Client, Span>();
const isOpen = (span: Span) => !span.getSpanJSON().end_timestamp;

const pageRequest = (): HttpRequestInfo => ({
  headers: pageHeaders(),
  url: location.href,
});

/** Start the span that covers loading the page. */
export const startPageLoadSpan = (
  client: Client,
  options: SpanOptions,
  trace?: { sentryTrace?: string | undefined; baggage?: string | undefined }
) => {
  client.hub.scope.setTransactionName(
    options.name === pageloadName ? location.pathname : options.name
  );
  const full: SpanOptions = {
    ...options,
    startTime: options.startTime ?? timeOrigin() / 1000,
  };
  client.emit("startPageLoadSpan", full, trace);
  const span = activeRoutes.get(client);
  if (span) {
    client.emit("afterStartPageLoadSpan", span);
  }
  return span;
};

/** Start the span that covers one navigation inside the page. */
export const startNavigationSpan = (
  client: Client,
  options: SpanOptions,
  info: NavigationInfo = {}
) => {
  client.emit("beforeStartNavigationSpan", options, info);
  client.emit("startNavigationSpan", options, info);
  const { isRedirect, url } = info;
  const { scope } = client.hub;
  const path = url && parseAddress(url)?.url.pathname;
  scope.setTransactionName(
    options.name === navigationName ? path || location.pathname : options.name
  );
  if (url && !isRedirect) {
    scope.setSDKProcessingMetadata({
      normalizedRequest: { ...pageRequest(), url },
    });
  }
  return activeRoutes.get(client);
};

const metaValue = (name: string) =>
  document.querySelector(`meta[name=${name}]`)?.getAttribute("content") ||
  undefined;
const serverTiming = (name: string) => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming
    ? entry.serverTiming.find((timing) => timing.name === name)?.description
    : undefined;
};
const traceValue = (name: string) => metaValue(name) || serverTiming(name);

const finishSpan = (span: Span, reason: string) => {
  span.setAttribute(names.finishReason, reason);
  span.end();
};
/** Creates and ends the route spans of one client. */
class RouteTracer {
  readonly #client: Client;
  readonly #options: BrowserTracingOptions;
  readonly #performance: PagePerformance;
  #lastInteraction: number | undefined;
  #manualPageload: Span | undefined;
  constructor(client: Client, options: BrowserTracingOptions) {
    this.#client = client;
    this.#options = options;
    this.#performance = new PagePerformance(
      client,
      options.ignoreResourceSpans
    );
  }

  listen() {
    const client = this.#client;
    const { signal } = client.hub;
    if (this.#options.detectRedirects ?? true) {
      const note = () => {
        this.#lastInteraction = wallSeconds();
      };
      window.addEventListener("click", note, { capture: true, signal });
      window.addEventListener("keydown", note, {
        capture: true,
        passive: true,
        signal,
      });
    }
    client.on("beforeIdleSpanEnd", (span) => this.#onEnd(span));
    client.on("startPageLoadSpan", (options, trace) => {
      if (client.hub.client === client) {
        this.#startPageLoad(options, trace);
      }
    });
    client.on("startNavigationSpan", (options, info) => {
      if (client.hub.client === client) {
        this.#startNavigation(options, info);
      }
    });
    client.on("endPageloadSpan", () => {
      if (this.#manualPageload) {
        finishSpan(this.#manualPageload, "reportPageLoaded");
      }
    });
    window.addEventListener(
      "pagehide",
      () => {
        this.#finishActive("documentHidden");
        void client.flush();
      },
      { signal }
    );
  }

  #finishActive(reason: string) {
    const active = activeRoutes.get(this.#client);
    if (active && isOpen(active)) {
      finishSpan(active, reason);
    }
  }
  #onEnd(span: Span) {
    const client = this.#client;
    if (activeRoutes.get(client) !== span) {
      return;
    }
    this.#performance.addTo(span);
    activeRoutes.delete(client);
    // Errors and requests after this span still belong to the same trace.
    const { scope, tracer } = client.hub;
    scope.setPropagationContext({
      ...scope.getPropagationContext(),
      dsc: tracer.contextOf(span),
      sampled: span.sampled,
      traceId: span.spanContext().traceId,
    });
    if (this.#manualPageload === span) {
      this.#manualPageload = undefined;
    }
  }

  #startPageLoad(
    options: SpanOptions,
    trace: {
      sentryTrace?: string | undefined;
      baggage?: string | undefined;
    } = {}
  ) {
    const { scope, tracer } = this.#client.hub;
    this.#finishActive("cancelled");
    const propagation = continuePropagation(
      trace.sentryTrace || traceValue("sentry-trace"),
      trace.baggage || traceValue("baggage")
    );
    if (!tracer.enabled) {
      propagation.propagationSpanId = spanId();
    }
    scope.setPropagationContext(propagation);
    scope.setSDKProcessingMetadata({ normalizedRequest: pageRequest() });
    this.#startRoute({ op: "pageload", ...options }, location.href);
  }
  #startNavigation(options: SpanOptions, { isRedirect, url }: NavigationInfo) {
    const { scope, tracer } = this.#client.hub;
    const address = url || location.href;
    if (isRedirect) {
      const now = wallSeconds();
      tracer
        .startInactive({
          ...this.#describe({ op: "navigation.redirect", ...options }, address),
          startTime: now,
        })
        .end(now);
      return;
    }
    this.#lastInteraction = undefined;
    this.#finishActive("cancelled");
    scope.setPropagationContext({
      propagationSpanId: tracer.enabled ? undefined : spanId(),
      sampleRand: Math.random(),
      traceId: hexId(),
    });
    scope.setSDKProcessingMetadata({ normalizedRequest: undefined });
    this.#startRoute(
      { op: "navigation", ...options, parentSpan: null },
      address
    );
  }

  #describe(options: SpanOptions, url: string): SpanOptions {
    const { beforeStartSpan } = this.#options;
    const { name } = options;
    const final = beforeStartSpan ? beforeStartSpan(options) : options;
    const address = parseAddress(url);
    const { urlQueryParams } = this.#client.getDataCollectionOptions();
    const attributes = { ...final.attributes };
    if (address?.url.pathname) {
      attributes[names.path] ??= address.url.pathname;
    }
    if (address && !address.relative) {
      attributes[names.url] ??= filterUrl(address.url.href, urlQueryParams);
    }
    if (final.name !== name) {
      attributes[nameSource] = "custom";
    }
    final.attributes = attributes;
    return final;
  }
  #startRoute(options: SpanOptions, url: string) {
    const client = this.#client;
    const isPageload = options.op === "pageload";
    const { childSpanTimeout, finalTimeout, idleTimeout } = this.#options;
    const manual = isPageload && this.#options.enableReportPageLoaded === true;
    const span = startIdleSpan(client.hub, this.#describe(options, url), {
      childSpanTimeout,
      disableAutoFinish: isPageload,
      finalTimeout,
      idleTimeout,
      trimIdleSpanEndTimestamp: !this.#options.enableReportPageLoaded,
    });
    activeRoutes.set(client, span);
    if (manual) {
      this.#manualPageload = span;
    } else if (isPageload) {
      const allow = () => {
        if (document.readyState !== "loading") {
          document.removeEventListener("readystatechange", allow);
          client.emit("idleSpanEnableAutoFinish", span);
        }
      };
      document.addEventListener("readystatechange", allow, {
        signal: client.hub.signal,
      });
      allow();
    }
  }

  /** A route that replaces a new one without any input is a redirect. */
  #isRedirect() {
    const active = activeRoutes.get(this.#client);
    if (!active || this.#options.detectRedirects === false) {
      return false;
    }
    const now = wallSeconds();
    return (
      now - active.getSpanJSON().start_timestamp <= redirectWindow &&
      (this.#lastInteraction === undefined ||
        now - this.#lastInteraction > redirectWindow)
    );
  }
  watchRoutes() {
    const client = this.#client;
    const {
      instrumentBfcacheRestore,
      instrumentNavigation,
      instrumentPageLoad,
    } = this.#options;
    let startingUrl: string | undefined = location.href;
    const nameOf = (fallback: string, path: string) =>
      client.streaming ? fallback : path;
    if (instrumentPageLoad ?? true) {
      startPageLoadSpan(client, {
        attributes: {
          [nameSource]: "url",
          [names.origin]: "auto.pageload.browser",
        },
        name: nameOf(pageloadName, location.pathname),
      });
    }
    if (instrumentNavigation ?? true) {
      watchHistory(client.hub, ({ from, to }) => {
        const isFirst = from === undefined && startingUrl?.includes(to);
        startingUrl = undefined;
        if (isFirst) {
          return;
        }
        const path = parseAddress(to)?.url.pathname ?? location.pathname;
        startNavigationSpan(
          client,
          {
            attributes: {
              [nameSource]: "url",
              [names.origin]: "auto.navigation.browser",
            },
            name: nameOf(navigationName, path),
          },
          { isRedirect: this.#isRedirect(), url: to }
        );
      });
    }
    if (instrumentBfcacheRestore ?? true) {
      window.addEventListener(
        "pageshow",
        ({ persisted }) => {
          if (!persisted) {
            return;
          }
          startingUrl = undefined;
          startNavigationSpan(
            client,
            {
              attributes: {
                [nameSource]: "url",
                [names.navigationType]: "back-forward-cache",
                [names.origin]: "auto.navigation.browser.bfcache",
              },
              name: nameOf(navigationName, location.pathname || "/"),
            },
            { url: location.href }
          );
        },
        { signal: client.hub.signal }
      );
    }
  }
}

/** An error that nothing handled fails the span it happened in. */
export const failSpansOnErrors = (client: Client) => {
  const { hub } = client;
  hub.topics.once("span-errors", () => {
    const fail = () =>
      hub.scope.span?.root.setStatus({ code: 2, message: "internal_error" });
    watchErrors(hub, fail);
    watchRejections(hub, fail);
  });
};
const cancelWhenHidden = ({ hub }: Client) => {
  document.addEventListener(
    "visibilitychange",
    () => {
      const root = hub.scope.span?.root;
      if (!document.hidden || !root) {
        return;
      }
      if (root.getSpanJSON().status === "ok") {
        root.setStatus({ code: 2, message: "cancelled" });
      }
      root.setAttribute("sentry.cancellation_reason", "document.hidden");
      root.end();
    },
    { signal: hub.signal }
  );
};

/** Trace page loads, navigations, requests and what the browser reports about them. */
export const browserTracingIntegration = (
  options: BrowserTracingOptions = {}
): Integration => {
  if ("enableElementTiming" in options) {
    warn(
      "[Sentry] `enableElementTiming` is deprecated and no longer has any effect. Use the standalone `elementTimingIntegration` instead."
    );
  }
  const isBot = isBotUserAgent();
  let routes: RouteTracer | undefined;
  return {
    afterAllSetup(client) {
      if (isBot) {
        return;
      }
      client.ensureStreaming();
      if (!client.getIntegrationByName("WebVitals")) {
        const { enableInp = true, webVitals } = options;
        const ignore = webVitals?.ignore ?? [];
        client.addIntegration(
          webVitalsIntegration({
            ...webVitals,
            ignore: enableInp ? ignore : [...ignore, "inp"],
          })
        );
      }
      const {
        consistentTraceSampling = false,
        linkPreviousTrace = "in-memory",
      } = options;
      if (linkPreviousTrace !== "off") {
        linkTraces(client, linkPreviousTrace, consistentTraceSampling);
      }
      routes?.watchRoutes();
      if (options.markBackgroundSpan ?? true) {
        cancelWhenHidden(client);
      }
      traceRequests(client, options);
    },
    name: "BrowserTracing",
    setup(client) {
      if (isBot) {
        return;
      }
      failSpansOnErrors(client);
      trackBlocking(
        client,
        options.enableLongAnimationFrame ?? true,
        options.enableLongTask ?? true
      );
      routes = new RouteTracer(client, options);
      routes.listen();
    },
  };
};
