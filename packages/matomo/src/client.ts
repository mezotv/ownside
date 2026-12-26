import { forgetAssignments } from "./experiments/assignments.js";
import { Matomo } from "./matomo.js";
import { callsFor } from "./options.js";
import type { MatomoOptions } from "./options.js";
import type { Tracker } from "./tracker.js";

export interface MatomoHandle {
  /** Record the visitor's choice. Matomo remembers a withdrawal in a cookie. */
  consent: (granted: boolean) => void;
  dispose: () => void;
  /** Send requests that wait for a batch. */
  flush: () => void;
  matomo: Matomo;
}
export interface MatomoClient extends MatomoHandle {
  tracker: Tracker;
}

/** Control consent for all trackers on a page. */
export const createHandle = (
  matomo: Matomo,
  { consent, siteId, trackPageView = siteId !== undefined }: MatomoOptions
): MatomoHandle => {
  let needsView = trackPageView;
  const view = () => {
    const [main] = matomo.getAsyncTrackers();
    if (needsView && main?.hasConsent()) {
      needsView = false;
      matomo.push(["trackPageView"]);
    }
  };
  /** A withdrawal after disposal still deletes what the trackers stored. */
  let disposed: readonly Tracker[] | undefined;
  let cookiesWithdrawn = false;
  const trackers = () => disposed ?? matomo.everyTracker;
  const handle: MatomoHandle = {
    consent(granted) {
      matomo.requireConsent(!granted);
      for (const tracker of granted ? matomo.everyTracker : trackers()) {
        if (!granted) {
          tracker.forgetConsentGiven();
          // Restricted data can still be sent, but without the visitor's ID.
          tracker.forgetCookieConsentGiven();
          tracker.forgetVisitorCookies();
        } else if (!tracker.hasVisitorConsented()) {
          tracker.setConsentGiven(cookiesWithdrawn || undefined);
        }
      }
      cookiesWithdrawn = !granted;
      if (granted) {
        view();
      } else {
        forgetAssignments();
      }
    },
    dispose() {
      disposed = trackers();
      matomo.dispose();
    },
    flush: () => matomo.flush(),
    matomo,
  };
  if (consent) {
    for (const tracker of matomo.everyTracker) {
      if (!tracker.hasConsent()) {
        tracker.setConsentGiven();
      }
    }
  }
  matomo.applyConsentOption(consent);
  view();
  return handle;
};

/** Start Matomo without adding anything to the page's globals. */
export const createMatomo = (
  options: MatomoOptions & Required<Pick<MatomoOptions, "siteId">>
): MatomoClient => {
  const calls = callsFor(options);
  if (calls.length === 0) {
    throw new TypeError(
      "Expected a site ID and a Matomo address: trackerUrl, matomoUrl or cloudId"
    );
  }
  const matomo = new Matomo();
  matomo.applyConsentOption(options.consent);
  for (const plugin of options.plugins ?? []) {
    plugin(matomo);
  }
  const tracker = matomo.addTracker();
  matomo.drain(calls);
  matomo.trigger("MatomoInitialized");
  matomo.initialized = true;
  return { ...createHandle(matomo, options), tracker };
};
