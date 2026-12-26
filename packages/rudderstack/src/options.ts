import type { RudderAnalytics } from "./api.js";
import type { CookieSettings, StorageType } from "./engines.js";
import type { EntryName, Strategy } from "./entries.js";
import type { LogLevel } from "./logger.js";
import type { PluginName } from "./settings.js";
import type { Fields } from "./values.js";

export interface StorageOptions extends Fields {
  cookie?: CookieSettings & Fields;
  encryption?: { version?: "legacy" | "v3" };
  /** Storage for single values. */
  entries?: Partial<Record<EntryName, { type: StorageType | "none" }>>;
  /** Rewrite values of older SDK versions. */
  migrate?: boolean;
  type?: StorageType | "none";
}
export interface ConsentManagementOptions extends Fields {
  allowedConsentIds?: string[];
  deniedConsentIds?: string[];
  enabled?: boolean;
  provider?: "custom" | "iubenda" | "ketch" | "oneTrust";
}
/** Options of the vendor's consent call. */
export interface ConsentOptions extends Fields {
  consentManagement?: ConsentManagementOptions;
  /** Drop the events that wait since before the decision. */
  discardPreConsentEvents?: boolean;
  integrations?: Fields;
  sendPageEvent?: boolean;
  storage?: StorageOptions;
  trackConsent?: boolean;
}
export interface QueueOptions extends Fields {
  backoffFactor?: number;
  backoffJitter?: number;
  batch?: {
    enabled?: boolean;
    flushInterval?: number;
    maxItems?: number;
    maxSize?: number;
  };
  maxAttempts?: number;
  maxItems?: number;
  maxRetryDelay?: number;
  minRetryDelay?: number;
  timerScaleFactor?: number;
}
export interface SessionOptions extends Fields {
  autoTrack?: boolean;
  cutOff?: { duration?: number; enabled?: boolean };
  /** Milliseconds without an event that end a session. */
  timeout?: number;
}

/** Options of the vendor's load call. */
export interface RudderStackLoadOptions {
  agentEvidence?: { enabled?: boolean };
  anonymousIdOptions?: {
    autoCapture?: { enabled?: boolean; source?: string };
  };
  autoTrack?: {
    enabled?: boolean;
    options?: Fields;
    pageLifecycle?: {
      enabled?: boolean;
      events?: string[];
      options?: Fields;
    };
  };
  beaconQueueOptions?: {
    deliveryPath?: string;
    flushQueueInterval?: number;
    maxItems?: number;
  };
  bufferDataPlaneEventsUntilReady?: boolean;
  configUrl?: string;
  consentManagement?: ConsentManagementOptions;
  /** Context for every event. */
  context?: Fields;
  dataPlaneEventsBufferTimeout?: number;
  dataServiceEndpoint?: string;
  destSDKBaseURL?: string;
  destinationsQueueOptions?: { maxItems?: number };
  externalAnonymousIdCookieName?: string;
  /** Account settings to use instead of a download. */
  getSourceConfig?: () => Fields | Promise<Fields | string> | string;
  integrations?: Fields;
  loadIntegration?: boolean;
  logLevel?: LogLevel;
  /** Runs after the client is loaded and the queued calls ran. */
  onLoaded?: (analytics: RudderAnalytics) => void;
  /** Parts of the SDK that run. By default the other options decide. */
  plugins?: PluginName[];
  pluginsSDKBaseURL?: string;
  preConsent?: {
    enabled?: boolean;
    events?: { delivery?: "buffer" | "immediate" };
    storage?: { enabled?: boolean; strategy?: Strategy };
  };
  queueOptions?: QueueOptions;
  sameDomainCookiesOnly?: boolean;
  sameSiteCookie?: "Lax" | "None" | "Strict";
  secureCookie?: boolean;
  /** Send a page event when a content blocker stops the settings. */
  sendAdblockPage?: boolean;
  sendAdblockPageOptions?: Fields;
  sessions?: SessionOptions;
  setCookieDomain?: string;
  sourceConfigurationOverride?: {
    destinations: { config?: Fields; enabled?: boolean; id: string }[];
  };
  storage?: StorageOptions;
  uaChTrackLevel?: "default" | "full" | "none";
  useBeacon?: boolean;
  useGlobalIntegrationsConfigInEvents?: boolean;
  useServerSideCookies?: boolean;
  vendorSdkVersionPolicy?: "strict";
}
