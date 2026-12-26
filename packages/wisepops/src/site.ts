import type { Fields } from "@ownside/core/values";

/** The version of the loader that this package follows. */
export const loaderVersion = "2.1.136";
export const service = "https://wisepops.net";
export const activity = "https://activity.wisepops.com";
/** Where Wisepops serves the code of classic campaigns. This package never loads it. */
export const campaignHost = "https://cdn.wisepops.com";
export const imageHost = "https://cdn.wisepops.net";
export const secondsInDay = 86_400;

export interface Goal {
  /** Revenue in cents that every conversion of this goal gets. */
  attributeRevenue?: number | null;
  hash: string;
  trackSelector?: string | null;
  trackUrl?: string | null;
  type: "CLICK" | "JAVASCRIPT" | "URL" | "WEB_PUSH_SUBSCRIPTION";
}

/** How the notification feed looks. The names are those of the Wisepops settings. */
export interface FeedSettings {
  arrow_color?: string;
  attention_alert_enabled?: boolean;
  bell_enabled?: boolean;
  button_border_color?: string;
  button_border_radius?: number | string;
  button_color?: string;
  button_text_color?: string;
  css?: string;
  dot_color?: string;
  feed_title?: string;
  font?: string;
  google_font?: string;
  second_step_button_color?: string;
  second_step_button_text_color?: string;
  text_color?: string;
  title_count?: boolean;
  widget_color?: string;
  widget_count_background?: string;
  widget_count_right?: number;
  widget_count_right_mobile?: number;
  widget_count_text_color?: string;
  widget_count_top?: number;
  widget_count_top_mobile?: number;
  widget_extra_count_right?: number;
  widget_extra_count_top?: number;
  widget_horizontal_offset?: number;
  widget_icon_color?: string;
  widget_image?: string;
  widget_image_alt?: string;
  widget_position?: string;
  widget_position_mobile?: string;
  widget_type?: string;
  widget_type_mobile?: string;
  widget_vertical_offset?: number;
  /** Show the "Notifications by Wisepops" link. */
  wisp_icon?: boolean;
}

export interface WisepopsSettings {
  /** Do not read the consent of Shopify's own banner. */
  disable_shopify_consent_check?: boolean;
  notifications?: FeedSettings;
  push?: { enabled?: boolean; service_worker_path?: string };
}

/** What Wisepops writes into the loader of an account. */
export interface WisepopsSite {
  /** The number of the account. */
  accountId?: string;
  goals?: readonly Goal[];
  /** The public key for web push subscriptions. */
  pushKey?: string;
  settings?: WisepopsSettings;
  /** The `h` parameter of the loader address. */
  siteId: string;
  /** The ID of the website, which push subscriptions carry. */
  websiteId?: string;
}

interface ShopifyConsentEvent extends Event {
  detail?: { marketingAllowed?: boolean };
}
export interface ShopifyPage {
  checkout?: { customer_id?: number | string };
  country?: string;
  customerPrivacy?: { marketingAllowed?: () => boolean };
  designMode?: boolean;
  loadFeatures?: (
    features: { name: string; version: string }[],
    done: (failure?: Error) => void
  ) => void;
  locale?: string;
  routes?: { root?: string };
}
export interface ShopifyMeta {
  page?: { customerId?: number | string };
  product?: { id?: number | string };
  selectedVariantId?: number | string;
}

/** Everything that this package reads from a page. */
export interface WisepopsHost extends Window {
  Shopify?: ShopifyPage;
  ShopifyAnalytics?: { meta?: ShopifyMeta };
  _wisepopsIgnoreConsentAPI?: boolean;
  dataLayer?: Fields[];
  zaius?: { VUID?: string };
}
export const hostOf = (view: Window) =>
  // SAFETY: Every added member is optional, so any window has this shape.
  view as WisepopsHost;

declare global {
  interface WindowEventMap {
    visibilitychange: Event;
    visitorConsentCollected: ShopifyConsentEvent;
  }
}
