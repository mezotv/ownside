import type { AutomaticContacts } from "./contacts.js";
import type { Redaction } from "./redaction.js";
import type { CreatedEvent, ModifiedEvent } from "./rules.js";
import type { UserDataFields } from "./user-fields.js";

export interface EnhancedMeasurement {
  downloads?: boolean;
  forms?: boolean;
  /** Measure a page view after pushState, replaceState and back or forward. */
  history?: boolean;
  outboundClicks?: boolean;
  scrolls?: boolean;
  /** Query parameters that hold a search term. */
  siteSearch?: readonly string[];
  /** Query parameters to report next to the search term, as `q_<name>`. */
  siteSearchDetails?: readonly string[];
  /** YouTube players with `enablejsapi=1` in their address. */
  videos?: boolean;
}

/**
 * User-provided data. An empty object lets hits carry the `user_data` that the page
 * supplies.
 */
export interface UserDataSettings {
  /** Read contact details from the page. Off unless you set it. */
  automatic?: AutomaticContacts;
  /** Analytics events that carry the identifiers. Advertising accounts ignore it. */
  events?: readonly string[];
  /** Where contact details are on the page. */
  fields?: UserDataFields;
}

/**
 * Settings of a Google Analytics property. The original receives them from Google
 * inside the script, so copy them from the admin pages of the property.
 */
export interface AnalyticsSettings {
  /** The regional collection host. Use "region1" for visitors in Europe. */
  collectionRegion?: string;
  /** The numeric ID of the Google tag. Hits report it, and work without it. */
  containerId?: string;
  createdEvents?: readonly CreatedEvent[];
  enhancedMeasurement?: EnhancedMeasurement;
  /** Join visits with signed-in Google users for advertising. */
  googleSignals?: boolean;
  /** The value of traffic_type for visits that the property defines as internal. */
  internalTraffic?: string;
  keyEvents?: readonly string[];
  /** Domains that share a visitor. Text matches a part of the host. */
  linkedDomains?: readonly (string | RegExp)[];
  modifiedEvents?: readonly ModifiedEvent[];
  redaction?: Redaction;
  /** Regions such as "GB" or "US-CA", or `true` for all regions. */
  regionalPrivacy?: {
    /** Send no city, screen size or detailed browser hints. */
    deviceAndGeo?: true | readonly string[];
    googleSignals?: true | readonly string[];
  };
  sessionMinutes?: number;
  /** Send a second identifier that links the visits of a signed-in user. */
  stitchVisitors?: boolean;
  /** User-provided data collection. */
  userData?: UserDataSettings;
}

/** Settings of a Google Ads account or a Floodlight configuration. */
export interface AdvertisingSettings {
  containerId?: string;
  /** Enhanced conversions. */
  userData?: UserDataSettings;
}
export type DestinationSettings = AdvertisingSettings & AnalyticsSettings;
