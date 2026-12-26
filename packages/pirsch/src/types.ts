type List = readonly string[] | string;

export interface EventOptions {
  /** Seconds, or any other whole number that you want to see in the dashboard. */
  duration?: number;
  meta?: Record<string, string>;
  /** Keep the event from ending a bounce. */
  non_interactive?: boolean;
}

export interface PirschOptions {
  /** Allow tracking on localhost. A host name also replaces the page's own. */
  dev?: boolean | string;
  /** Do not report clicks on links to files. */
  disableDownloads?: boolean;
  /** Do not report `pushState` and `popstate` navigation. */
  disableHistory?: boolean;
  disableOutboundLinks?: boolean;
  disablePageViews?: boolean;
  /** Remove the query from addresses. */
  disableQuery?: boolean;
  disableReferrer?: boolean;
  disableResolution?: boolean;
  /** Report to more dashboards, as `host.example` or `host.example:identification-code`. */
  domain?: List;
  downloadEventName?: string;
  /** File extensions to add to the standard ones. */
  downloadExtensions?: List;
  /** Keep sessions alive while the page is open. */
  enableSessions?: boolean;
  eventEndpoint?: string;
  /** Regular expressions for paths to ignore. They are tested once, on load. */
  exclude?: List;
  /** Follow `pirsch-extended.js`, which has fewer features than `pa.js`. */
  extended?: boolean;
  hitEndpoint?: string;
  identificationCode: string;
  /** Regular expressions for the only paths to track. They are tested once, on load. */
  include?: List;
  notFoundEventName?: string;
  outboundLinkEventName?: string;
  /** One value for all domains, or one for each. */
  pathPrefix?: List;
  pathSuffix?: List;
  sessionEndpoint?: string;
  /** Milliseconds between session requests. Defaults to a minute. */
  sessionInterval?: number;
  /** Remove the fragment from addresses. */
  stripAnchor?: boolean;
  /** Labels for every page view and event. */
  tags?: Record<string, string>;
  titlePrefix?: List;
  titleSuffix?: List;
}

export const listOf = (value: List = []): readonly string[] => {
  if (Array.isArray(value)) {
    return value;
  }
  return value ? String(value).split(",") : [];
};
