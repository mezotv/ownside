import type { Value } from "@ownside/core/values";

export type SnapEvent =
  | "ACHIEVEMENT_UNLOCKED"
  | "ADD_BILLING"
  | "ADD_CART"
  | "ADD_TO_WISHLIST"
  | "AD_CLICK"
  | "AD_VIEW"
  | "APP_INSTALL"
  | "APP_OPEN"
  | "COMPLETE_TUTORIAL"
  | "CUSTOM_EVENT_1"
  | "CUSTOM_EVENT_2"
  | "CUSTOM_EVENT_3"
  | "CUSTOM_EVENT_4"
  | "CUSTOM_EVENT_5"
  | "INVITE"
  | "LEVEL_COMPLETE"
  | "LIST_VIEW"
  | "LOGIN"
  | "PAGE_VIEW"
  | "PURCHASE"
  | "RATE"
  | "REMOVE_FROM_CART"
  | "RESERVE"
  | "SAVE"
  | "SEARCH"
  | "SHARE"
  | "SIGN_UP"
  | "SPENT_CREDITS"
  | "START_CHECKOUT"
  | "START_TRIAL"
  | "SUBSCRIBE"
  | "VIEW_CART"
  | "VIEW_CONTENT";
/** A standard event, or a custom name. */
export type SnapEventName = SnapEvent | (string & Record<never, never>);

/** Details that identify a visitor. Names, email addresses and phone numbers are hashed before sending. */
export interface SnapUser {
  age?: number | string;
  click_id?: string;
  external_id?: string;
  firstname?: string;
  geo_city?: string;
  geo_country?: string;
  geo_postal_code?: string;
  geo_region?: string;
  ip_address?: string;
  lastname?: string;
  user_email?: string;
  user_hashed_email?: string;
  user_hashed_phone_number?: string;
  user_phone_number?: string;
  /** Your own visitor ID in UUID form. */
  uuid_c1?: string;
  [name: string]: Value;
}
export interface SnapProperties extends SnapUser {
  brands?: string[];
  /** Identifies the same event in the Conversions API. */
  client_dedup_id?: string;
  /** ISO 4217 code, such as USD. */
  currency?: string;
  customer_status?: "new" | "reactivated" | "returning";
  data_use?: string;
  delivery_method?: "curbside" | "delivery" | "in_store";
  description?: string;
  event_tag?: string;
  item_category?: string;
  item_ids?: string[];
  number_items?: number | string;
  payment_info_available?: 0 | 1;
  price?: number | string;
  search_string?: string;
  sign_up_method?: string;
  success?: 0 | 1;
  transaction_id?: string;
}
