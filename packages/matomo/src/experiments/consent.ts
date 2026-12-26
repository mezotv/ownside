import type { Tracker } from "../tracker.js";

type SiteList = readonly (number | string)[];
/** Matomo publishes which sites need consent for experiments. */
export interface ConsentSites {
  blocked?: SiteList;
  needs?: SiteList;
  open?: SiteList;
  others?: "blocked" | "needs" | "open";
}
interface ConsentGlobals extends Window {
  matomoAbTestingConsentSites?: ConsentSites | null;
}
const host = (): ConsentGlobals => window;

const includes = (sites: SiteList | undefined, site: number) =>
  sites?.some((entry) => Number(entry) === site) ?? false;

const modeOf = (
  { blocked, needs, open, others }: ConsentSites,
  site: number
) => {
  if (includes(needs, site)) {
    return "needs";
  }
  if (includes(blocked, site)) {
    return "blocked";
  }
  const isListed = includes(open, site);
  return !isListed && (others === "needs" || others === "blocked")
    ? others
    : "open";
};

export const needsConsent = () => {
  const sites = host().matomoAbTestingConsentSites;
  return Boolean(
    sites &&
    (sites.others === "needs" ||
      sites.others === "blocked" ||
      sites.needs?.length ||
      sites.blocked?.length)
  );
};

/** Tell if experiments may run for all of these trackers. */
export const allowsExperiments = (trackers: readonly Tracker[]) => {
  const sites = host().matomoAbTestingConsentSites;
  if (!sites || !needsConsent()) {
    return true;
  }
  return (
    trackers.length > 0 &&
    trackers.every((tracker) => {
      const mode = modeOf(sites, Number(tracker.getSiteId()));
      return mode === "needs"
        ? tracker.hasVisitorConsented()
        : mode === "open" && !Number.isNaN(Number(tracker.getSiteId()));
    })
  );
};
