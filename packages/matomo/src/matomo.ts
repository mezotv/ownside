import { isCallable } from "@ownside/core/callable";

import type { CrashAnalytics } from "./crashes/crash-analytics.js";
import type { AbTesting } from "./experiments/ab-testing.js";
import type { FormAnalytics } from "./forms/form-analytics.js";
import type { MediaAnalytics } from "./media/media-analytics.js";
import { listenForOptOut } from "./opt-out.js";
import { Page, reportError } from "./page.js";
import type { Handler } from "./page.js";
import type { HeatmapSessionRecording } from "./recordings/heatmap-session-recording.js";
import { Tracker } from "./tracker.js";
import type { Argument, Call, Label, Plugin } from "./types.js";
import { isVisible, wasSeen } from "./visibility.js";

interface Named {
  valueOf: () => object;
}
type Method = (this: Named, ...values: Argument[]) => void;
const memberOf = (target: Named, name: string) =>
  // SAFETY: Snippets name members with text. The callers check what they find.
  (target as Named & Partial<Record<string, Method & Named>>)[name];
const methodOf = (target: Named | undefined, name: string) => {
  const member = target && memberOf(target, name);
  return isCallable(member) ? member : undefined;
};

/** Matomo applies these settings before anything else in the queue. */
const first = [
  "addTracker",
  "enableFileTracking",
  "forgetCookieConsentGiven",
  "requireCookieConsent",
  "requireConsentForRestrictedData",
  "disableBrowserFeatureDetection",
  "disableCampaignParameters",
  "disableCookies",
  "setTrackerUrl",
  "setAPIUrl",
  "enableCrossDomainLinking",
  "setCrossDomainLinkingTimeout",
  "setSessionCookieTimeout",
  "setVisitorCookieTimeout",
  "setCookieNamePrefix",
  "setCookieSameSite",
  "setSecureCookie",
  "setCookiePath",
  "setCookieDomain",
  "setReferrerUrlMaxLength",
  "setDomains",
  "setUserId",
  "setVisitorId",
  "setSiteId",
  "alwaysUseSendBeacon",
  "disableAlwaysUseSendBeacon",
  "enableLinkTracking",
  "setCookieConsentGiven",
  "requireConsent",
  "setConsentGiven",
  "disablePerformanceTracking",
  "setPagePerformanceTiming",
  "setExcludedQueryParams",
  "setExcludedReferrers",
];
const repeatable = new Set(["addTracker", "enableLinkTracking"]);
const onlyFirst = new Set(["addTracker", "setTrackerUrl", "setSiteId"]);

const isCall = (entry: Call | null | undefined): entry is Call =>
  Boolean(entry?.length);

const inOrder = (calls: readonly Call[]) => {
  const early = first.flatMap((name) => {
    const matches = calls.filter(([method]) => method === name);
    if (matches.length > 1 && !repeatable.has(name)) {
      reportError(
        `The queue calls Matomo's ${name} more than once. Only the last call has an effect.`
      );
    }
    return matches;
  });
  return [...early, ...calls.filter((call) => !early.includes(call))];
};

/** The object that Matomo's script exposes as window.Matomo. */
export class Matomo {
  readonly #page = new Page();
  #missed: Call[] = [];
  initialized = false;
  /** Plugins set these. */
  AbTesting?: AbTesting;
  CrashAnalytics?: CrashAnalytics;
  FormAnalytics?: FormAnalytics;
  HeatmapSessionRecording?: HeatmapSessionRecording;
  MediaAnalytics?: MediaAnalytics;
  readonly JSON = JSON;
  readonly DOM = {
    addEventListener: (
      element: EventTarget,
      name: string,
      listener: (event: Event) => void,
      capture = false
    ) => {
      element.addEventListener(name, listener, {
        capture,
        signal: this.#page.signal,
      });
    },
    isNodeVisible: isVisible,
    isOrWasNodeVisible: wasSeen,
    onLoad: (task: () => void) => this.#page.whenLoaded(task),
    onReady: (task: () => void) => this.#page.whenReady(task),
  };

  constructor() {
    const page = this.#page;
    page.listen(window, "beforeunload", () => {
      page.unloading = true;
      page.run("unload");
    });
    window.addEventListener(
      "visibilitychange",
      () => {
        if (!page.unloading && document.visibilityState === "hidden") {
          page.run("unload");
        }
      },
      { signal: page.signal }
    );
    listenForOptOut(page);
  }

  get signal() {
    return this.#page.signal;
  }

  on(event: string, handler: Handler) {
    this.#page.on(event, handler);
  }

  off(event: string, handler: Handler) {
    this.#page.off(event, handler);
  }

  trigger(event: string, values?: (Argument | Tracker)[], context?: Window) {
    this.#page.trigger(event, values, context);
  }

  /** Add parameters to requests, or run code before the page closes. */
  addPlugin(name: string, plugin: Plugin) {
    this.#page.plugins.set(name, plugin);
  }

  /** Create a tracker that does not receive queued calls. */
  getTracker(trackerUrl?: string, siteId?: Label) {
    return new Tracker(
      this.#page,
      trackerUrl ?? this.getAsyncTracker()?.getTrackerUrl(),
      siteId ?? this.getAsyncTracker()?.getSiteId()
    );
  }

  /** Apply the consent option before any plugin, tracker or call runs. */
  applyConsentOption(consent: boolean | undefined) {
    this.requireConsent(consent === false);
    this.#page.undecided = consent === false;
  }
  /** Apply a decision of the visitor to trackers that the page makes later. */
  requireConsent(isRequired: boolean) {
    this.#page.undecided = false;
    this.#page.requiresConsent = isRequired;
    this.#page.installing = isRequired && !this.initialized;
  }
  get requiresConsent() {
    return this.#page.requiresConsent;
  }
  /** Every tracker of the page, not only those that receive queued calls. */
  get everyTracker(): readonly Tracker[] {
    return this.#page.created;
  }

  getAsyncTrackers() {
    return this.#page.trackers;
  }

  #createFirst(trackerUrl?: string | null, siteId?: Label | null) {
    const tracker = new Tracker(
      this.#page,
      trackerUrl ?? undefined,
      siteId ?? undefined
    );
    this.#page.trackers.push(tracker);
    this.onFirstTracker?.();
    this.#page.trigger("TrackerAdded", [tracker]);
    return tracker;
  }

  /** The installer runs the page's queue as soon as a tracker exists. */
  onFirstTracker?: () => void;

  addTracker(trackerUrl?: string | null, siteId?: Label) {
    const [main] = this.#page.trackers;
    return main
      ? main.addTracker(trackerUrl, siteId)
      : this.#createFirst(trackerUrl, siteId);
  }

  /** The main tracker, or the one for an address and a site. */
  getAsyncTracker(trackerUrl?: string | null, siteId?: Label | null) {
    const [main] = this.#page.trackers;
    if (!main) {
      return this.#createFirst(trackerUrl, siteId);
    }
    if (!trackerUrl && !siteId) {
      return main;
    }
    const url = trackerUrl ?? main.getTrackerUrl();
    const site = String(siteId ?? main.getSiteId());
    return this.#page.trackers.find(
      (tracker) =>
        String(tracker.getSiteId()) === site && tracker.getTrackerUrl() === url
    );
  }

  /** Repeat queued calls to a plugin that was not there before. */
  retryMissedPluginCalls() {
    const calls = this.#missed;
    this.#missed = [];
    this.push(...calls);
  }

  #callNamed(name: string, call: Call) {
    const [, ...values] = call;
    for (const tracker of this.#page.trackers) {
      const [plugin = "", member] = name.split(".");
      const target: Named | undefined =
        member === undefined ? tracker : memberOf(tracker, plugin);
      if (!target) {
        this.#missed.push(call);
        return;
      }
      const method = methodOf(target, member ?? name);
      if (method) {
        method.apply(target, values);
      } else {
        const message = `Matomo has no method "${name}".`;
        reportError(message);
        if (member === undefined) {
          throw new TypeError(message);
        }
      }
      if (onlyFirst.has(name)) {
        return;
      }
    }
  }

  #apply(call: Call) {
    const [method, ...values] = call;
    if (isCallable(method)) {
      for (const tracker of this.#page.trackers) {
        method.apply(tracker, values);
      }
      return;
    }
    const [plugin = "", member] = method.split("::");
    if (!plugin || member === undefined) {
      this.#callNamed(method, call);
      return;
    }
    const target = memberOf(this, plugin);
    const found = methodOf(target, member);
    if (target && found) {
      found.apply(target, values);
    } else {
      this.#missed.push(call);
    }
  }

  /** Run queued calls on every tracker. */
  push(...calls: Call[]) {
    for (const call of calls) {
      this.#apply(call);
    }
  }

  /** Run the calls that a page queued before this script started. */
  drain(calls: readonly (Call | null | undefined)[]) {
    for (const call of inOrder(calls.filter(isCall))) {
      try {
        this.#apply(call);
      } catch (error) {
        // One wrong call must not stop the calls after it.
        reportError(`Matomo could not run a queued call: ${String(error)}`);
      }
    }
  }

  /** Send everything that waits for a batch. */
  flush() {
    for (const tracker of this.#page.trackers) {
      tracker.sendQueuedRequests();
    }
  }

  dispose() {
    this.#page.dispose();
  }
}
