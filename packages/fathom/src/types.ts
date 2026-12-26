export type EventPayload = Record<string, string | number | boolean>;

/** Fields appended to a collector request. */
export type CollectorFields = Record<string, string | number | undefined>;

export interface PageViewOptions {
  /** Address to report instead of the current or canonical page. */
  url?: string;
  referrer?: string;
}

export interface FathomOptions {
  /** Site ID from Fathom. */
  site: string;
  /** Report the first page. Defaults to true. */
  auto?: boolean;
  /** Prefer the page's canonical link. Defaults to true. */
  canonical?: boolean;
  /** Send nothing when the browser asks sites not to track. */
  honorDnt?: boolean;
  /** Follow client-side navigation. */
  spa?: "off" | "auto" | "history" | "hash";
  /** Hostnames that never report. */
  excludedDomains?: readonly string[];
  /** When set, only these hostnames report. */
  includedDomains?: readonly string[];
  /** Collector address. Defaults to https://cdn.usefathom.com/. */
  endpoint?: string;
}
