const words = (text: string) => new Set(text.trim().split(/\s+/u));

/** Settings and structured members that a page can pass but hits do not repeat. */
export const settingNames = words(`
  _extracted_data _fpm_parameters _sst_parameters
  allow_ad_personalization_signals allow_display_features allow_enhanced_conversions
  allow_google_signals cookie_domain cookie_expires cookie_flags cookie_name cookie_path
  cookie_prefix cookie_update custom_map delivery_postal_code developer_id
  dynamic_event_settings event_callback event_settings event_timeout
  first_party_collection ga_restrict_domain google_analysis_params google_signals
  google_tld groups internal_traffic_results is_legacy_converted is_legacy_loaded items
  linker redact_device_info referral_exclusion_definition restricted_data_processing send_page_view send_to
  server_container_3p_enrichment server_container_url session_duration
  session_engaged_time transport_url update user_data user_data_settings user_properties
`);

export const itemEvents = words(`
  add_payment_info add_shipping_info add_to_cart remove_from_cart view_cart begin_checkout
  select_item view_item_list select_promotion view_promotion purchase refund view_item
  add_to_wishlist
`);

/** Members with a short name that apply to the whole request. */
export const requestNames = new Map([
  ["client_id", "cid"],
  ["ignore_referrer", "ir"],
  ["language", "ul"],
  ["non_interaction", "ni"],
  ["screen_resolution", "sr"],
  ["traffic_type", "tt"],
]);

/** Members with a short name that a batch repeats only where events differ. */
export const eventNames = new Map([
  ["campaign_content", "cc"],
  ["campaign_id", "ci"],
  ["campaign_medium", "cm"],
  ["campaign_name", "cn"],
  ["campaign_source", "cs"],
  ["campaign_term", "ck"],
  ["currency", "cu"],
  ["page_location", "dl"],
  ["page_path", "dp"],
  ["page_referrer", "dr"],
  ["page_title", "dt"],
  ["session_engaged", "seg"],
  ["session_id", "sid"],
  ["session_number", "sct"],
  ["user_id", "uid"],
]);

export const campaignNames = [
  "content",
  "id",
  "medium",
  "name",
  "source",
  "term",
].map((name) => `campaign_${name}`);

const usage = new Map([
  ["allow_interest_groups", 1],
  ["server_container_url", 2],
  ["transport_url", 2],
  ["ads_data_redaction", 3],
  ["customer_lifetime_value", 4],
  ["allow_custom_scripts", 5],
  ["cookie_domain", 6],
  ["cookie_flags", 6],
  ["cookie_path", 6],
  ["cookie_prefix", 6],
  ["cookie_update", 6],
  ["cookie_expires", 7],
  ["restricted_data_processing", 9],
  ["allow_display_features", 10],
  ["allow_google_signals", 11],
]);

/** Settings that a hit reports as used. */
export const usageFlags = (names: Iterable<string>) =>
  [...names].flatMap((name) => usage.get(name) ?? []);

const reserved = /^(?:_|ga_|google_|gtag\.|firebase_)/u;
export const isReserved = (name: string) => reserved.test(name);

/** The mandatory part of `set("developer_id.dAbC", true)`. */
export const developerPrefix = "developer_id.";
