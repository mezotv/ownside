import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Page } from "./page.js";
import type { Tracker } from "./tracker.js";
import { hostOf } from "./url.js";

interface SyncRegistration extends ServiceWorkerRegistration {
  sync?: { register: (name: string) => Promise<void> };
}

const answer = (message: Fields, { origin }: MessageEvent<string>) => {
  for (const frame of document.querySelectorAll("iframe")) {
    if (hostOf(frame.src) === hostOf(origin)) {
      frame.contentWindow?.postMessage(JSON.stringify(message), origin);
    }
  }
};

/** An address without encryption cannot vouch for a consent that it reports. */
const isTrusted = (tracker: Tracker, origin: string) => {
  const address = tracker.getMatomoUrl();
  if (!URL.canParse(address, location.href)) {
    return false;
  }
  const { host, origin: own } = new URL(address, location.href);
  return origin === own || origin === `https://${host}`;
};

const choose = (tracker: Tracker, tracked: boolean) => {
  if (!tracked) {
    tracker.optUserOut();
    return;
  }
  if (!tracker.isRestrictedDataConsentRequired()) {
    tracker.rememberConsentGiven();
    return;
  }
  tracker.forgetUserOptOut();
  if (tracker.isConsentRequired()) {
    tracker.rememberConsentGiven();
  }
};

const state = (tracker: Tracker) => ({
  maq_optout_by_default: tracker.isConsentRequired(),
  maq_url: tracker.getMatomoUrl(),
});

/** Answer Matomo's opt-out form, which runs in a frame. */
export const listenForOptOut = (page: Page) => {
  page.listen(window, "message", (event: MessageEvent<string>) => {
    const { data, origin } = event;
    const tracker =
      origin &&
      page.trackers.find(
        (entry) => hostOf(entry.getMatomoUrl()) === hostOf(origin)
      );
    const message = tracker && parseFields(data);
    if (!message) {
      return;
    }
    if (message.maq_initial_value !== undefined) {
      const initial = message.maq_initial_value && tracker.hasConsent();
      answer({ maq_opted_in: initial, ...state(tracker) }, event);
    } else if (message.maq_opted_in !== undefined) {
      if (message.maq_opted_in && !isTrusted(tracker, origin)) {
        return;
      }
      for (const entry of page.trackers) {
        choose(entry, Boolean(message.maq_opted_in));
      }
      const last = page.trackers.at(-1) ?? tracker;
      answer(
        { maq_confirm_opted_in: last.hasConsent(), ...state(last) },
        event
      );
    }
  });
  // Matomo's optional service worker keeps requests while the visitor is offline.
  page.listen(window, "online", async () => {
    try {
      const worker: SyncRegistration = await navigator.serviceWorker.ready;
      await worker.sync?.register("matomoSync");
    } catch {
      // The browser or the page does not allow background sync.
    }
  });
};
