import type { AdobeHost } from "./page.js";
import { createStorage } from "./satellite-storage.js";
import type { StorageArea } from "./satellite-storage.js";

export const coreStorage = (
  host: AdobeHost,
  area: StorageArea,
  name: string,
  warn: (message: string) => void
) =>
  createStorage(host, area, `com.adobe.reactor.core.${name}.`, () =>
    warn(`"${area}" is not available on the window object.`)
  );

/** Count visits and page views, for the conditions that ask about them. */
export const createVisits = (
  host: AdobeHost,
  warn: (message: string) => void
) => {
  const visitor = coreStorage(host, "localStorage", "visitorTracking", warn);
  const session = coreStorage(host, "sessionStorage", "visitorTracking", warn);
  const visits = {
    isNew: () => visits.sessions() === 1,
    landingPage: () => session.get("landingPage"),
    lifetimeViews: () => Number(visitor.get("pagesViewed")),
    minutes: () =>
      Math.floor((Date.now() - Number(session.get("landingTime"))) / 60_000),
    sessionViews: () => Number(session.get("pagesViewed")),
    sessions: () => Number(visitor.get("sessionCount")),
    source: () => session.get("trafficSource"),
  };
  if (!visits.landingPage()) {
    session.set("landingPage", host.location.href);
    session.set("landingTime", Date.now());
    visitor.set("sessionCount", visits.sessions() + 1);
  }
  visitor.set("pagesViewed", visits.lifetimeViews() + 1);
  session.set("pagesViewed", visits.sessionViews() + 1);
  if (!visits.source()) {
    session.set("trafficSource", document.referrer);
  }
  return visits;
};
export type Visits = ReturnType<typeof createVisits>;
