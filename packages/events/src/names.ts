type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";
type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
type RestOfName<Text, Count extends 0[]> = Text extends ""
  ? true
  : Count["length"] extends 40
    ? false
    : Text extends `${Letter | Digit | "_"}${infer Rest}`
      ? RestOfName<Rest, [...Count, 0]>
      : false;
/** Whether a literal is a name that the runtime accepts. */
export type IsName<Text> = Text extends `${Letter}${infer Rest}`
  ? RestOfName<Rest, [0]>
  : false;
export type NameRule =
  "Use lowercase letters, digits and underscores, at most 40, starting with a letter.";
export const nameRule: NameRule =
  "Use lowercase letters, digits and underscores, at most 40, starting with a letter.";
const validName = /^[a-z][a-z0-9_]{0,39}$/u;
export const isName = (name: string) => validName.test(name);

const eventPrefixes = ["ga_", "google_", "firebase_", "gtag"] as const;
const fieldPrefixes = [
  ...eventPrefixes,
  "allow_",
  "cookie_",
  "server_container_",
  "session_",
  "campaign_",
  "page_",
  "event_",
  "user_",
] as const;
const googleFields = [
  "ads_data_redaction",
  "campaign",
  "client_id",
  "custom_map",
  "customer_lifetime_value",
  "debug_mode",
  "delivery_postal_code",
  "developer_id",
  "distinct_id",
  "dynamic_event_settings",
  "first_party_collection",
  "groups",
  "ignore_referrer",
  "internal_traffic_results",
  "is_legacy_converted",
  "is_legacy_loaded",
  "items",
  "language",
  "linker",
  "non_interaction",
  "redact_device_info",
  "referral_exclusion_definition",
  "restricted_data_processing",
  "screen_resolution",
  "send_page_view",
  "send_to",
  "token",
  "traffic_type",
  "transport_url",
  "update",
  "url_passthrough",
] as const;
const googleEvents = [
  "click",
  "conversion",
  "error",
  "exception",
  "file_download",
  "first_open",
  "first_visit",
  "form_start",
  "form_submit",
  "in_app_purchase",
  "page_view",
  "scroll",
  "session_start",
  "user_engagement",
  "video_complete",
  "video_progress",
  "video_start",
  "view_complete",
  "view_search_results",
] as const;
const ownsideEvents = [
  "page_leave",
  "web_vitals",
  "long_task",
  "network_request",
  "resource_load",
  "runtime_error",
] as const;

export type ReservedField =
  | `${(typeof fieldPrefixes)[number]}${string}`
  | (typeof googleFields)[number];
export type ReservedEvent =
  | `${(typeof eventPrefixes)[number]}${string}`
  | (typeof googleEvents)[number]
  | (typeof ownsideEvents)[number];

const isListed = (
  name: string,
  names: readonly string[],
  prefixes: readonly string[]
) => names.includes(name) || prefixes.some((prefix) => name.startsWith(prefix));
/** Google Analytics reads these fields as settings. */
export const isGoogleField = (name: string) =>
  isListed(name, googleFields, fieldPrefixes);
/** Google Analytics keeps these events for itself. */
export const isGoogleEvent = (name: string) =>
  isListed(name, googleEvents, eventPrefixes);
/** Ownside uses these events for automatic measurements, whichever vendors are listed. */
export const isOwnsideEvent = (name: string) =>
  isListed(name, ownsideEvents, []);
