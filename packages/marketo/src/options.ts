export interface MunchkinOptions {
  /** Extra Munchkin IDs that receive a copy of every event. */
  altIds?: string[] | null;
  /** Ask Marketo to anonymize the visitor's IP address. */
  anonymizeIP?: boolean | null;
  /** Do not send the page visit during init. */
  apiOnly?: boolean | null;
  /** Accepted for compatibility. Requests never block the page here. */
  asyncOnly?: boolean | null;
  /** Accepted for compatibility. Unload never waits on a timer here. */
  clickTime?: number | null;
  /** Create a cookie for visitors Marketo does not know yet. Defaults to true. */
  cookieAnon?: boolean | null;
  cookieLifeDays?: number | null;
  customName?: string | null;
  /** Number of host labels to keep in the cookie domain. */
  domainLevel?: number | null;
  domainSelectorV2?: boolean | null;
  externalSource?: string | null;
  /** Add the secure attribute to cookies. */
  httpsOnly?: boolean | null;
  /** Personalized link token. Defaults to the mkt_tok URL parameter. */
  mkt_tok?: string | null;
  /** Override the collection origin, including the trailing slash. */
  notifyPrefix?: string | null;
  orgId?: string | null;
  replayDetectLimit?: number | null;
  /** Send with navigator.sendBeacon. Defaults to true. */
  useBeaconAPI?: boolean | null;
  /** Reuse a visitor token created on another host. */
  visitorToken?: string | null;
  /** Workspace that receives the activity. */
  wsInfo?: string | null;
  /** Experience Cloud ID as org:region:id. */
  _ecid?: string | null;
  /** Refresh the cookie from your landing page domain in every browser, not only Safari. */
  _itpMitigationForAll?: boolean | null;
}

export const defaults = {
  clickTime: 350,
  cookieAnon: true,
  cookieLifeDays: 730,
  replayDetectLimit: 5000,
  useBeaconAPI: true,
} satisfies MunchkinOptions;

const names = [
  "altIds",
  "anonymizeIP",
  "apiOnly",
  "asyncOnly",
  "clickTime",
  "cookieAnon",
  "cookieLifeDays",
  "customName",
  "domainLevel",
  "domainSelectorV2",
  "externalSource",
  "httpsOnly",
  "mkt_tok",
  "notifyPrefix",
  "orgId",
  "replayDetectLimit",
  "useBeaconAPI",
  "visitorToken",
  "wsInfo",
  "_ecid",
  "_itpMitigationForAll",
] as const satisfies (keyof MunchkinOptions)[];

/** Keep known settings only. A null leaves the current value in place. */
export const mergeOptions = (
  current: MunchkinOptions,
  changes: MunchkinOptions
): MunchkinOptions => {
  const accepted = names
    .filter((name) => changes[name] !== undefined && changes[name] !== null)
    .map((name) => [name, changes[name]] as const);
  return { ...current, ...Object.fromEntries(accepted) };
};

export interface PageVisit {
  /** Path to report. Defaults to the current path. */
  url?: string;
  /** Query string to report. */
  params?: string;
  /** Page name to report. */
  name?: string;
}

export interface LinkClick {
  href: string;
}
