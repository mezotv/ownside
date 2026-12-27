import { observeVitals } from "@ownside/core/vitals";

import type { Context } from "./context.js";
import type { EventParts } from "./events.js";

/** Report how fast the page loads and how it responds. */
export const watchVitals = (
  { hosts, settings, signal }: Context,
  { pages, session, visitor }: EventParts,
  measure = observeVitals
) => {
  const start = performance.now();
  const vitals = measure(
    ({ name, navigationType, rating, value }) => {
      // The original starts to listen too late for a page that is already painted.
      const isEarly =
        name === "FCP" &&
        navigationType !== "back-forward-cache" &&
        value < start;
      if (signal.aborted || isEarly) {
        return;
      }
      navigator.sendBeacon(
        `https://${hosts.api}/web-vitals/vitals`,
        JSON.stringify({
          hashes: { href: pages.getUrlHash(), path: pages.getPathHash() },
          metric: { name, navigationType, rating, value },
          pageId: pages.getPageId(),
          sessionId: session.getSessionId(),
          siteId: settings.getSiteId(),
          visitorId: visitor.getVisitorId(),
        })
      );
    },
    { metrics: ["FCP", "LCP", "CLS", "INP"] }
  );
  signal.addEventListener("abort", vitals.dispose, { once: true });
};
