import type { Fields } from "@ownside/core/values";

import type { CookieOptions } from "./stores.js";

/** Delivery settings, in the form that `clearbit.initialize` takes them. */
export interface DeliverySettings {
  /** Name the installed integrations in every event. */
  addBundledMetadata?: boolean;
  /** Host and path of the collector. Defaults to app.clearbit.com/v1. */
  apiHost?: string;
  apiKey?: string;
  /** Hosts that share one visitor ID between unrelated domains. */
  crossDomainIdServers?: string[];
  /** Save events in local storage and send them again after a network failure. */
  retryQueue?: boolean;
  unbundledIntegrations?: string[];
}
export interface Settings {
  Clearbit?: DeliverySettings;
  /** Settings of integrations that the page added. */
  [name: string]: DeliverySettings | Fields | undefined;
}
export interface IdentityOptions {
  cookie?: { key?: string; oldKey?: string };
  localStorage?: { key?: string };
  /** False keeps the identifier and the traits in memory. */
  persist?: boolean;
}
export interface InitializeOptions {
  cookie?: CookieOptions;
  group?: IdentityOptions;
  /** Send a page event right away. */
  initialPageview?: boolean;
  localStorage?: { enabled?: boolean };
  /** Events to leave out, and integrations to switch off per event. */
  plan?: {
    track?: Record<string, { enabled?: boolean; integrations?: Fields }>;
  };
  user?: IdentityOptions;
}
