import type { Fields } from "@ownside/core/values";

import { currentCampaign } from "./attribution.js";

interface NavigationTiming extends PerformanceEntry {
  responseStatus?: number;
}
const longestTitle = 300;

/** The HTTP status of the page, where the browser tells it. */
export const pageStatus = () => {
  const [entry]: NavigationTiming[] =
    performance.getEntriesByType("navigation");
  return entry?.responseStatus || undefined;
};
export const pageTitle = () =>
  document.title
    .trim()
    .slice(0, longestTitle)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trim() || undefined;

export const visitDetails = {
  page: (): Fields => ({
    ...currentCampaign(),
    pageUrl: location.href,
    referrer: document.referrer,
    responseStatus: pageStatus(),
    userAgent: navigator.userAgent,
  }),
  title: pageTitle,
};
export type VisitDetails = typeof visitDetails;

const readZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return null;
  }
};
export const browserDetails = (): Fields => ({
  browserLocale: navigator.language || undefined,
  maxTouchPoints: navigator.maxTouchPoints,
  timeZone: readZone() ?? undefined,
});
export const pageLocation = () => {
  const { hash, href, pathname, search } = location;
  return { hash, href, pathname, referrer: document.referrer, search };
};
