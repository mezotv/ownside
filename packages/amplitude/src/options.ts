import type { Fields } from "@ownside/core/values";
import type { observeVitals } from "@ownside/core/vitals";

import type { CookieScope } from "./cookie-store.js";
import type { AmplitudeEvent } from "./events.js";
import type { Identify } from "./identify.js";
import type { Logger } from "./logger.js";
import type { Store } from "./stores.js";
import type { TransportOptions, TransportType } from "./transport.js";

export type UrlRule = RegExp | string;
export type PatternRule = RegExp | { description?: string; pattern: string };

export interface AttributionOptions {
  /** Ignore referrers on the domain of the page, always or only without campaign parameters. */
  excludeInternalReferrers?:
    | boolean
    | { condition?: "always" | "ifEmptyCampaign" };
  /** Referring domains that never start a campaign. Defaults to the site's own domain. */
  excludeReferrers?: UrlRule[];
  /** Also send an `[Amplitude] Attribution` event at each navigation. For `eventProperty` only. */
  fallbackAttributionEvent?: boolean;
  /** The value of `initial_*` properties without a parameter. Defaults to `EMPTY`. */
  initialEmptyValue?: string;
  resetSessionOnNewCampaign?: boolean;
  /** Store the campaign on the user, on each event, or both. */
  trackingMethod?:
    | "eventProperty"
    | "userProperty"
    | ("eventProperty" | "userProperty")[];
}
export interface PageViewOptions {
  eventType?: string;
  trackHistoryChanges?: "all" | "pathOnly";
  /** `attribution` turns only campaign events into page views. */
  trackOn?: "attribution" | (() => boolean);
}
export interface FormOptions {
  shouldTrackSubmit?: (event: SubmitEvent) => boolean;
}
export type ActionType = "change" | "click";
export type ShouldTrack = (action: ActionType, element: Element) => boolean;
export interface DataSource {
  attribute?: string;
  elementExtractType?: "ATTRIBUTE" | "TEXT";
  scope?: string;
  selector?: string;
  sourceType: string;
}
export interface LabeledEvent {
  definition: {
    event_type: string;
    filters: {
      subprop_key: string;
      subprop_op: string;
      subprop_value: string[];
    }[];
  }[];
  id: string;
}
export interface PageTrigger {
  actions: (
    | string
    | { actionType: string; dataSource: DataSource; destinationKey: string }
  )[];
  conditions: { match: { eventId: string }; type: string }[];
  id: string;
}
export interface PageActions {
  labeledEvents?: Record<string, LabeledEvent>;
  triggers?: PageTrigger[];
}
export interface ElementOptions {
  /** Elements that count when a click on them changes the page. */
  actionClickAllowlist?: string[];
  /** Report only elements that match one of these. This limits the scope of autocapture. */
  cssSelectorAllowlist?: string[];
  /** Attributes with this prefix become `[Amplitude] Element Attributes`. */
  dataAttributePrefix?: string;
  exposureDuration?: number;
  maskTextRegex?: PatternRule[];
  pageActions?: PageActions;
  pageUrlAllowlist?: UrlRule[];
  pageUrlExcludelist?: (UrlRule | { pattern: string })[];
  shouldTrackEventResolver?: ShouldTrack;
  viewportContentUpdated?: { enabled?: boolean; exposureDuration?: number };
}
export interface ClickListOptions {
  cssSelectorAllowlist?: string[];
}
export interface FrustrationOptions extends Pick<
  ElementOptions,
  | "dataAttributePrefix"
  | "maskTextRegex"
  | "pageUrlAllowlist"
  | "shouldTrackEventResolver"
> {
  deadClicks?: boolean | ClickListOptions | null;
  errorClicks?: boolean | ClickListOptions | null;
  pageUrlExcludelist?: UrlRule[];
  rageClicks?: boolean | ClickListOptions | null;
  thrashedCursor?:
    | boolean
    | { directionChanges?: number; threshold?: number }
    | null;
}
export interface BodyRule {
  /** JSON pointers. `*` matches one part and `**` any number. */
  allowlist?: string[];
  blocklist?: string[];
  excludelist?: string[];
}
export interface CaptureRule {
  hosts?: string[] | undefined;
  methods?: string[];
  requestBody?: BodyRule;
  /** Header names, or true for a list of harmless ones. */
  requestHeaders?: boolean | string[];
  responseBody?: BodyRule;
  responseHeaders?: boolean | string[];
  /** Such as `400-499,500`. Defaults to `500-599`. */
  statusCodeRange?: string;
  urls?: UrlRule[];
}
export interface NetworkOptions {
  captureRules?: CaptureRule[];
  ignoreAmplitudeRequests?: boolean;
  ignoreHosts?: string[];
}
export interface PerformanceOptions extends Pick<
  ElementOptions,
  "pageUrlAllowlist"
> {
  mainThreadBlock?: boolean | { durationThreshold?: number };
  pageUrlExcludelist?: UrlRule[];
}
export interface AutocaptureOptions {
  attribution?: boolean | AttributionOptions;
  /** Clicks and changes of elements. Off by default. */
  elementInteractions?: boolean | ElementOptions;
  fileDownloads?: boolean;
  formInteractions?: boolean | FormOptions;
  /** Rage clicks, dead clicks, error clicks and thrashed cursors. Off by default. */
  frustrationInteractions?: boolean | FrustrationOptions;
  /** Failed requests of the page. Off by default. */
  networkTracking?: boolean | NetworkOptions;
  pageUrlEnrichment?: boolean;
  pageViews?: boolean | PageViewOptions;
  /** Long tasks. Off by default. */
  performanceTracking?: boolean | PerformanceOptions;
  sessions?: boolean;
  webVitals?: boolean;
}
export type Autocapture = boolean | AutocaptureOptions;

export interface IngestionMetadata {
  sourceName?: string;
  sourceVersion?: string;
}
export interface AmplitudeOptions {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  appVersion?: string;
  /** What to collect automatically. */
  autocapture?: Autocapture;
  cookieOptions?: CookieScope & {
    /** Take over and remove the cookie of the older SDK. Defaults to true. */
    upgrade?: boolean;
  };
  /** Change an event or drop it with null. This replaces functions stored in Amplitude's settings. */
  customEnrichment?:
    | boolean
    | ((event: AmplitudeEvent) => AmplitudeEvent | null);
  /** The older name of `autocapture`. */
  defaultTracking?: Autocapture;
  deviceId?: string;
  diagnosticsSampleRate?: number;
  /** Send counters about this SDK to Amplitude when the project is sampled. Defaults to true. */
  enableDiagnostics?: boolean;
  /** Compress requests to your own `serverUrl` as well. */
  enableRequestBodyCompression?: boolean;
  fetchRemoteConfig?: boolean;
  flushIntervalMillis?: number;
  flushMaxRetries?: number;
  flushQueueSize?: number;
  /** User properties to set when a session starts. */
  identify?: Identify;
  /** Where the identity is kept. */
  identityStorage?: "cookie" | "localStorage" | "none" | "sessionStorage";
  ingestionMetadata?: IngestionMetadata;
  instanceName?: string;
  logLevel?: number;
  loggerProvider?: Logger;
  minIdLength?: number;
  networkTrackingOptions?: NetworkOptions;
  /** True holds events back. Null turns the connection check off. */
  offline?: boolean | null;
  optOut?: boolean;
  partnerId?: string;
  plan?: Fields;
  /** Settings of the project in Amplitude, fetched as JSON. */
  remoteConfig?: { fetchRemoteConfig?: boolean; serverUrl?: string };
  serverUrl?: string;
  serverZone?: "EU" | "US";
  sessionId?: number;
  /** Milliseconds without events that end a session. Defaults to 30 minutes. */
  sessionTimeout?: number;
  /** Where waiting events are kept. */
  storageProvider?: Store;
  trackingOptions?: {
    ipAddress?: boolean;
    language?: boolean;
    platform?: boolean;
  };
  transport?: TransportOptions | TransportType;
  useBatch?: boolean;
  userId?: string | undefined;
}
