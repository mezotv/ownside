import type { Fields } from "@ownside/core/values";
import type { observeVitals } from "@ownside/core/vitals";

import type { IdentityProvider } from "./identity/index.js";
import type { GetWorkOSUser } from "./identity/workos.js";
import type { CleanUrl } from "./page-ids.js";
import type { ReplayPlugin } from "./recorder/index.js";

/** Edit an event in place, or return false to drop it. */
export type EventHook = (event: Fields) => boolean | undefined;

export interface DatabuddyOptions {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  /** Ask Databuddy to store anonymous IDs in hashed form only. */
  anonymizeVisitorIds?: boolean;
  /** Defaults to https://basket.databuddy.cc. */
  apiUrl?: string;
  /** Send page events when this many wait. Defaults to 10. */
  batchSize?: number;
  /** The longest time that events wait, in ms. Defaults to 5000. */
  batchTimeout?: number;
  /** Runs for every event, with its kind in `type`. An error drops the event. */
  beforeSend?: EventHook;
  /**
   * Name the elements inside this part of the page in rage clicks, dead clicks and
   * form fields. Without a scope these are only counted.
   */
  captureScope?: ParentNode;
  /** Remove linked visitor IDs from the address. Defaults to true. */
  cleanUrl?: CleanUrl;
  /** The Client ID of your website. */
  clientId: string;
  /**
   * Defaults to true. A function is asked again before anything is stored or sent.
   * It suits a consent tool that keeps its own state.
   */
  consent?: boolean | (() => boolean);
  /** Stop when this cookie has another value, as `name=value`. A missing cookie allows tracking. */
  consentCookie?: string;
  /** Read again before every event, so it can also be changed later. */
  disabled?: boolean;
  /** Defaults to true. */
  enableRetries?: boolean;
  /** Return false to drop a page event. */
  filter?: (event: Fields) => boolean;
  /** Needed for `identifyFrom: "workos"`. */
  getWorkOSUser?: GetWorkOSUser;
  /** Identify the signed-in user of this provider. */
  identifyFrom?: IdentityProvider;
  /** Track automated browsers too. */
  ignoreBotDetection?: boolean;
  /** The first delay before another attempt, in ms. Defaults to 500. */
  initialRetryDelay?: number;
  /** Pass the visitor on to your other domains. */
  linkDomains?: readonly string[];
  /** Replace the parts of a path that a star matches, such as `/users/*`. */
  maskPatterns?: readonly string[];
  /** Defaults to 3. */
  maxRetries?: number;
  /** Record sessions. Pass `replay()` from `@ownside/databuddy/replay`. */
  replay?: ReplayPlugin;
  /** The share of sessions to report, from 0 to 1. Custom events are always sent. */
  samplingRate?: number;
  /** Defaults to "web". */
  sdk?: string;
  /** Defaults to "2.0.0". */
  sdkVersion?: string;
  /** Do not track pages with these paths. */
  skipPatterns?: readonly string[];
  /** Remove these fields from every event. */
  stripParams?: readonly string[];
  /** Report clicks on elements that have `data-track`. */
  trackAttributes?: boolean;
  trackErrors?: boolean;
  /** Treat the fragment as part of the page address. */
  trackHashChanges?: boolean;
  /** Measure clicks, keys, scrolling and form use. Defaults to true. */
  trackInteractions?: boolean;
  /** Report the timing of every request that the page makes. */
  trackNetwork?: boolean;
  trackOutgoingLinks?: boolean;
  trackWebVitals?: boolean;
  /** Send events as images. Identity, groups, replay and unload events are not available. */
  usePixel?: boolean;
}

/** Why nothing is tracked, or null. */
export type DisabledReason =
  | "bot"
  | "config"
  | "consent"
  | "gpc"
  | "localhost"
  | "opt_out"
  | "stopped"
  | null;

export const warn = (message: string) => {
  console.warn(`[Databuddy] ${message}`);
};
