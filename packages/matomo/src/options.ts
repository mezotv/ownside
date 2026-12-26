import type { Matomo } from "./matomo.js";
import type { Call, Label } from "./types.js";

/** Add a Matomo plugin, such as mediaAnalytics, to a page. */
export type MatomoPlugin = (matomo: Matomo) => void;

export interface MatomoOptions {
  /** Matomo Cloud host or account, for example "example.matomo.cloud". */
  cloudId?: string;
  /**
   * Pass false until the visitor agrees. Matomo then sends nothing and stores
   * no visitor cookies. Pass true to replace an earlier opt-out. Without a
   * value, only an opt-out that the browser remembers stops tracking.
   */
  consent?: boolean;
  disableCookies?: boolean;
  /** Track downloads and links to other sites. */
  enableLinkTracking?: boolean;
  /** Address of a Matomo installation, for example "https://matomo.example.com". */
  matomoUrl?: string;
  plugins?: readonly MatomoPlugin[];
  siteId?: Label;
  /** Defaults to true when a site ID is given. */
  trackPageView?: boolean;
  /** Address that receives requests. Defaults to matomo.php of the installation. */
  trackerUrl?: string;
}

const trimSlashes = (value: string) => value.replace(/\/+$/u, "");

export const trackerUrlOf = ({
  cloudId,
  matomoUrl,
  trackerUrl,
}: MatomoOptions) => {
  if (trackerUrl) {
    return trackerUrl;
  }
  if (matomoUrl) {
    return `${trimSlashes(matomoUrl)}/matomo.php`;
  }
  const host = trimSlashes(cloudId ?? "").replace(/^https?:\/\//u, "");
  if (!host) {
    return "";
  }
  return `https://${host.includes(".") ? host : `${host}.matomo.cloud`}/matomo.php`;
};

/** The queue calls that Matomo's snippet would make for these options. */
export const callsFor = (options: MatomoOptions): Call[] => {
  const { siteId } = options;
  const trackerUrl = trackerUrlOf(options);
  if (siteId === undefined || !trackerUrl) {
    return [];
  }
  const calls: Call[] = [
    ["setTrackerUrl", trackerUrl],
    ["setSiteId", siteId],
  ];
  if (options.enableLinkTracking) {
    calls.push(["enableLinkTracking"]);
  }
  if (options.disableCookies) {
    calls.push(["disableCookies"]);
  }
  return calls;
};
