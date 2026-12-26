import type { Fields, Value } from "@ownside/core/values";

import type { GuideScript } from "./guide-scripts.js";

/** A change to the address that Pendo reports. */
export interface UrlTransform {
  action:
    | "AddTo"
    | "AllowOnlyKeys"
    | "Clear"
    | "ExcludeKeys"
    | "ForceSecure"
    | "Replace";
  attr: "hash" | "hostname" | "href" | "pathname" | "protocol" | "search";
  data?: Value | ((current: string, url: URL) => Value);
  /** Where the change applies. The default is `location`. */
  target?: string | string[];
}
export interface LocationOptions {
  /** False watches the address with a timer instead of the history of the page. */
  pushState?: boolean;
  /** An address to report instead of the address of the page. */
  setUrl?: string | URL | (() => string | URL);
  transforms?: UrlTransform[];
}
/** Handlers that the page adds with `guides` and `events` options. */
export interface GuideOptions {
  attachPoint?: string | (() => Element | null);
  delay?: boolean;
  disabled?: boolean;
  globalScripts?: GuideScript[];
  timeout?: number;
}
/** The options of `pendo.initialize`. Names follow the documentation of Pendo. */
export interface PendoOptions {
  account?: Fields;
  additionalPublicAppIds?: string[];
  aiAgents?: Fields[];
  adoptHost?: string;
  /** Hashes of trusted origins: SHA-1 as base64url without padding. */
  allowedOriginServerHashes?: string[];
  /** Origins that can send messages and give guides their content. */
  allowedOriginServers?: (
    | string
    | RegExp
    | { regexp?: boolean; value: string }
  )[];
  allowMixedApiKeyFrames?: boolean;
  allowedText?: string[];
  allowPartnerAnalyticsForwarding?: boolean;
  analytics?: { excludeEvents?: string[]; localStorageUnload?: boolean };
  appAutoOrdering?: string[];
  annotateUrl?: () => Fields | string[] | undefined;
  apiKey?: string;
  assetHost?: string;
  buildId?: string;
  contentHost?: string;
  cookieConsentCollection?: Fields;
  cookieConsentTiers?: string | string[];
  cookieDomain?: string;
  dataHost?: string;
  disableCookies?: boolean;
  disableGlobalCSS?: boolean;
  disableGuidePseudoStyles?: boolean;
  disableAutoInitialize?: boolean;
  disableGuides?: boolean;
  disablePersistence?: boolean;
  doNotTrackGuides?: boolean;
  dropAnonymous?: boolean;
  enableGuideTimeout?: boolean;
  enforceAllowedOriginServers?: boolean;
  events?: Record<string, (...values: never[]) => Value>;
  excludeAllText?: boolean;
  excludeNonGuideAnalytics?: boolean;
  forceAnonymous?: boolean;
  forcedLeader?: boolean;
  frameIdentitySync?: boolean;
  frameIdentityTopDownOnly?: boolean;
  guideMarkdown?: boolean;
  guides?: GuideOptions;
  /** Compare the content of guides with its checksum before they show. */
  guideValidation?: boolean;
  guideSeenTimeoutLength?: number;
  identityStorageLifetime?: number;
  identityStorageSuffix?: string;
  ignoreHashRouting?: boolean;
  initializeImmediately?: boolean;
  initializeWhenVisible?: boolean;
  inlineStyleNonce?: string;
  jwt?: string;
  leaderKey?: string | string[];
  localStorageOnly?: boolean;
  location?: LocationOptions;
  maxCookieTTLDays?: number;
  /** Find elements in open shadow roots too. Needs `preferMutationObserver`. */
  observeShadowRoots?: boolean;
  oemAccountId?: string;
  parentAccount?: Fields;
  preferBroadcastChannel?: boolean;
  preferMutationObserver?: boolean;
  preventCodeInjection?: boolean;
  queryStringWhitelist?: string[] | (() => string[]);
  requestSegmentFlags?: boolean;
  sanitizeUrl?: (url: string) => string;
  sendEventsWithPostOnly?: boolean;
  signingKeyName?: string;
  storage?: { allowKeys?: string | string[] };
  visitor?: Fields;
  visitorId?: string;
  xhrWhitelist?: string[];
  /** Other settings, under the names that the documentation of Pendo gives them. */
  settings?: Fields;
}

export type SettingFunction = (...values: never[]) => Setting;
export interface SettingRecord {
  [name: string]: Setting;
}
export type Setting =
  | Value
  | Element
  | RegExp
  | SettingFunction
  | SettingRecord
  | Setting[]
  | URL;

/** The sources of a setting: the page, the account and the global object. */
type Source = "account" | "global" | "page";
interface Rule {
  aliases?: string[];
  /** Any source that differs from the default wins, whatever its rank. */
  any?: boolean;
  from?: Source[];
  value?: Value;
}
const page: Source[] = ["page"];
const account: Source[] = ["account"];
const both: Source[] = ["page", "account"];
const reversed: Source[] = ["account", "page"];
const standard: Source[] = ["page", "account", "global"];

export const rules = {
  additionalPublicAppIds: { aliases: ["additionalApiKeys"], from: reversed },
  adoptPrioritizeAdoptGuides: { from: account, value: false },
  allowMixedApiKeyFrames: { from: both, value: true },
  allowPartnerAnalyticsForwarding: { from: page, value: false },
  allowedText: { any: true, from: reversed, value: [] },
  "analytics.excludeEvents": { from: both, value: [] },
  "analytics.localStorageUnload": { from: both, value: false },
  annotateUrl: { from: page },
  appAutoOrdering: { from: both },
  blockWebSDKMetadata: {
    aliases: ["blockAgentMetadata"],
    from: account,
    value: false,
  },
  cacheGuides: { from: both, value: false },
  cacheGuidesTimeout: { from: account, value: 600_000 },
  disableCookies: { from: both },
  disableGlobalCSS: { from: both, value: false },
  disableGuidePseudoStyles: { from: both, value: false },
  disableImportantStyleAttributes: { from: both, value: false },
  disablePendo: { from: both, value: false },
  disablePersistence: { from: both },
  disablePrefetch: { from: both },
  doNotTrackGuides: { from: both },
  enableAllEmbeddedGuideEvents: { from: account, value: false },
  enableGuideTimeout: { from: reversed, value: false },
  enableSignedMetadata: { from: account, value: false },
  enforceAllowedOriginServers: { from: both, value: false },
  errorClickLogging: { from: account, value: false },
  eventPropertyMatchParents: { from: both, value: true },
  excludeAllText: { any: true, from: reversed, value: false },
  excludeNonGuideAnalytics: { from: both, value: false },
  forceAnonymous: { from: both, value: false },
  forcedLeader: { from: both, value: false },
  formValidation: { from: account, value: false },
  frameIdentitySync: { from: both, value: false },
  frameIdentityTopDownOnly: { from: both, value: true },
  guideMarkdown: { from: both, value: false },
  guidePollAutoAdvance: { from: account, value: false },
  guideSeenTimeoutLength: { from: reversed, value: 10_000 },
  guideValidation: { from: both, value: false },
  "guides.attachPoint": { from: page },
  "guides.delay": { aliases: ["delayGuides"], from: page, value: false },
  "guides.disabled": { aliases: ["disableGuides"], from: page, value: false },
  "guides.globalScripts": { from: both, value: [] },
  "guides.timeout": { aliases: ["guideTimeout"], from: page },
  htmlAttributeBlacklist: { from: account },
  htmlAttributes: { from: account },
  initializeImmediately: { from: both, value: false },
  initializeWhenVisible: { from: account, value: false },
  inlineStyleNonce: { from: page },
  interceptPreventDefault: { from: both, value: true },
  interceptStopPropagation: { from: both, value: true },
  leaderApplication: { from: both, value: [] },
  leaderKey: { from: both, value: [] },
  "location.pushState": { from: both, value: true },
  maxCookieTTLDays: { from: both, value: Infinity },
  observeShadowRoots: { from: both, value: false },
  oemAccountId: { from: page },
  performanceMetricsEnabled: { from: both, value: true },
  performanceMetricsSampleRate: { from: both, value: 10 },
  preferBroadcastChannel: { from: both, value: true },
  preferMutationObserver: { from: both, value: false },
  preventCodeInjection: {
    any: true,
    from: ["account", "page", "global"],
    value: false,
  },
  preventUnloadListener: { from: both, value: true },
  promotedWebSDKMetadataConfigurations: {
    aliases: ["promotedAgentMetadataConfigurations"],
    from: account,
  },
  publicAppId: { aliases: ["apiKey"], from: reversed },
  queryStringWhitelist: { from: page },
  sanitizeUrl: { from: page },
  sendEventsWithPostOnly: { from: both, value: false },
  siblingSelectors: { from: account },
  "storage.allowKeys": { from: page, value: "*" },
  "syntheticClicks.elementRemoval": {
    aliases: ["interceptElementRemoval"],
    from: both,
    value: false,
  },
  "syntheticClicks.targetChanged": { from: both, value: true },
  useInertForBackdrop: { from: both, value: false },
  whiteLabelSettings: { from: account },
} satisfies Record<string, Rule>;
export const ruleFor = (name: string): Rule | undefined =>
  new Map<string, Rule>(Object.entries(rules)).get(name);
export const fallbackSources = standard;
