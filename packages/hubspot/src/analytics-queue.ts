import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import { followClicks } from "./analytics-clicks.js";
import type { Tracker, TrackerMethods } from "./analytics.js";
import { follow, takeAll, takeCommands } from "./queues.js";
import { findElements } from "./selector-search.js";

/** Helpers that functions in the `_hsq` queue receive besides the tracker. */
export const pageHelpers = {
  find: (selector: string) => findElements(selector),
  utils: {
    addEventListener: (
      target: EventTarget,
      type: string,
      listener: (event: Event) => void,
      capture = false
    ) => target.addEventListener(type, listener, { capture }),
    each: <Item>(
      items: readonly Item[],
      visit: (index: number, item: Item) => void
    ) => {
      for (const [index, item] of items.entries()) {
        visit(index, item);
      }
    },
    preventDefault: (event: Event) => event.preventDefault(),
    removeEventListener: (
      target: EventTarget,
      type: string,
      listener: (event: Event) => void,
      capture = false
    ) => target.removeEventListener(type, listener, { capture }),
  },
};
/** Every command of the `_hsq` queue, with the arguments of its method. */
export type AnalyticsCommand = {
  [Name in keyof TrackerMethods]: readonly [
    Name,
    ...Parameters<TrackerMethods[Name]>,
  ];
}[keyof TrackerMethods];
export type AnalyticsEntry =
  | AnalyticsCommand
  | ((tracker: TrackerMethods, helpers: typeof pageHelpers) => void);

const early = [
  new Set(["setTrackingDomain", "setCookiesToSubdomain"]),
  new Set(["addHashedCookieDomain", "enableSecureCookie", "setTrackingGate"]),
];
const facts = new Set([
  "setPortalId",
  "setCanonicalUrl",
  "setPath",
  "setContentType",
  "setContentMetadata",
  "setPageId",
  "setTargetedContentMetadata",
  "identify",
  "setDebugMode",
  "setLimitTrackingToCookieDomains",
  "setTrackingEnabled",
  "doNotTrack",
]);
const view = "trackPageView";

/** Run the waiting commands in HubSpot's order, and later ones at once. */
export const runAnalytics = (
  tracker: Tracker,
  queue: AnalyticsEntry[],
  {
    clicks,
    isLate,
    signal,
  }: {
    clicks: boolean;
    /** Whether an entry arrived while the visitor refused. It then reports nothing. */
    isLate: (entry: AnalyticsEntry) => boolean;
    signal: AbortSignal;
  }
) => {
  const { methods } = tracker;
  const apply = (entry: AnalyticsEntry) => {
    try {
      if (isCallable(entry)) {
        entry(methods, pageHelpers);
        return;
      }
      if (!Array.isArray(entry)) {
        return;
      }
      const [name, ...values] = entry;
      if (Object.hasOwn(methods, name)) {
        // SAFETY: The type of the queue ties the arguments of a command to its method.
        const method = methods[name as AnalyticsCommand[0]] as (
          ...input: readonly Value[]
        ) => void;
        // SAFETY: See above. Pages without types get the errors that HubSpot reports.
        method(...(values as Value[]));
      }
    } catch (error) {
      if (error instanceof Error) {
        tracker.reportError(error);
      }
    }
  };
  const run = (entry: AnalyticsEntry) => {
    if (isLate(entry)) {
      tracker.mute(() => apply(entry));
    } else {
      apply(entry);
    }
  };
  follow(queue, run, signal);
  for (const names of early) {
    takeCommands(queue, names, run);
  }
  tracker.begin();
  if (
    clicks &&
    queue.some((entry) => Array.isArray(entry) && entry[0] === view)
  ) {
    followClicks(signal, (properties) =>
      methods.trackClickEvent({ properties })
    );
  }
  takeCommands(queue, facts, run);
  takeCommands(queue, new Set([view]), run);
  takeAll(queue, run);
};
