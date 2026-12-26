import type { CustomIntegration } from "./destinations.js";
import type { ConsentOptions, RudderStackLoadOptions } from "./options.js";
import type { Argument, Fields, Value } from "./values.js";

/** An ID or a record with traits, followed by traits, options and a callback. */
type EventMethod = (...values: Argument[]) => void;

/** The methods that RudderStack documents for the page global. */
export interface RudderAnalytics {
  addCustomIntegration: (
    destinationId: string,
    integration: CustomIntegration
  ) => void;
  /** New ID, previous ID, options, callback. */
  alias: EventMethod;
  clearCustomContext: () => void;
  /** Report a decision to RudderStack's own consent features. */
  consent: (options?: ConsentOptions) => void;
  endSession: () => void;
  /** The same object. This package serves one account per page. */
  getAnalyticsInstance: (writeKey?: string) => RudderAnalytics;
  getAnonymousId: (options?: Value) => string | undefined;
  getCustomContext: () => Fields;
  getGroupId: () => string;
  getGroupTraits: () => Fields;
  getSessionId: () => number | null;
  getUserId: () => string;
  getUserTraits: () => Fields;
  /** Group ID, traits, options, callback. */
  group: EventMethod;
  /** User ID, traits, options, callback. */
  identify: EventMethod;
  /** Start with an account. Only the first valid call counts. */
  load: (
    writeKey: string,
    dataPlaneUrl: string,
    options?: RudderStackLoadOptions
  ) => void;
  /** Category, name, properties, options, callback. */
  page: EventMethod;
  ready: (listener: () => void) => void;
  /** True also replaces the anonymous ID. A record names single entries. */
  reset: (options?: boolean | { entries?: Record<string, boolean> }) => void;
  setAnonymousId: (id?: string, linker?: string) => void;
  /** Token for device mode transformations. */
  setAuthToken: (token: string) => void;
  /** Accepted for snippets that call it, without an effect. */
  setDefaultInstanceKey: (writeKey: string) => void;
  /** Add context to all later events. */
  setCustomContext: (context: Fields) => void;
  startSession: (id?: number) => void;
  /** Event name, properties, options, callback. */
  track: EventMethod;
}
