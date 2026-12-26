import type { LinkType } from "./links.js";
import type { Matomo } from "./matomo.js";
import type { CustomData, Label } from "./types.js";

/** Globals of the first Piwik snippets, which call one function per page view. */
export interface LegacyGlobals {
  piwik_download_extensions?: string | string[];
  piwik_hosts_alias?: string | string[];
  piwik_ignore_classes?: string | string[];
  piwik_install_tracker?: Label | boolean;
  piwik_log?: (
    title: string,
    siteId: Label,
    trackerUrl: string,
    data?: CustomData
  ) => void;
  piwik_track?: (
    url: string,
    siteId: Label,
    trackerUrl: string,
    type: LinkType
  ) => void;
  piwik_tracker_pause?: number;
}

/** Create window.piwik_log for pages that still use the first snippet. */
export const createLegacyLog =
  (matomo: Matomo, host: LegacyGlobals): LegacyGlobals["piwik_log"] =>
  (title, siteId, trackerUrl, data) => {
    const tracker = matomo.getTracker(trackerUrl, siteId);
    tracker.setDocumentTitle(title);
    tracker.setCustomData(data ?? null);
    if (host.piwik_tracker_pause) {
      tracker.setLinkTrackingTimer(host.piwik_tracker_pause);
    }
    if (host.piwik_download_extensions) {
      tracker.setDownloadExtensions(host.piwik_download_extensions);
    }
    if (host.piwik_hosts_alias) {
      tracker.setDomains(host.piwik_hosts_alias);
    }
    if (host.piwik_ignore_classes) {
      tracker.setIgnoreClasses(host.piwik_ignore_classes);
    }
    tracker.trackPageView();
    if (host.piwik_install_tracker) {
      host.piwik_track = (url, site, address, type) => {
        tracker.setSiteId(site);
        tracker.setTrackerUrl(address);
        tracker.trackLink(url, type);
      };
      tracker.enableLinkTracking();
    }
  };
