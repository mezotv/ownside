import type { Fields } from "@ownside/core/values";

import { developerIds } from "./advertising-consent.js";
import type { Context } from "./context.js";
import type { CookieSettings } from "./cookies.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { cookieSettings } from "./identity.js";
import { settingNames } from "./names.js";
import { parameterName } from "./redaction.js";
import { isGiven, isTrue, textOfValue } from "./values.js";

/** The conversion linker of a Tag Manager container works without an account. */
export const linkerEvent = "gtm.linker";

/** Settings that only advertising accounts know. */
const advertisingNames = new Set([
  "ads_data_redaction",
  "allow_custom_scripts",
  "allow_interest_groups",
  "aw_remarketing",
  "aw_remarketing_only",
  "conversion_cookie_prefix",
  "conversion_linker",
  "conversion_linker_disabled",
  "dc_custom_params",
  "dc_natural_search",
  "disable_merchant_reported_purchases",
  "enhanced_conversions",
  "firebase_id",
  "oref",
  "phone_conversion_callback",
  "phone_conversion_css_class",
  "phone_conversion_number",
  "phone_conversion_options",
  "tracking_id",
  "url_passthrough",
]);

/** Settings of Analytics that conversions and remarketing repeat like any other value. */
const repeatedNames = new Set([
  "allow_display_features",
  "allow_google_signals",
  "cookie_name",
  "cookie_path",
  "cookie_update",
  "event_timeout",
  "ga_restrict_domain",
  "google_signals",
  "google_tld",
  "redact_device_info",
  "server_container_3p_enrichment",
  "session_duration",
  "session_engaged_time",
]);

/** The parameters that came with the command itself, without settings. */
export const eventFields = (
  { config, fields, name }: TagEvent,
  repeats: (field: string) => boolean
): Fields =>
  Object.fromEntries(
    Object.entries(
      name === "gtag.config" ? { ...config, ...fields } : fields
    ).filter(
      ([field, value]) =>
        value !== undefined &&
        (!settingNames.has(field) || repeats(field)) &&
        !advertisingNames.has(field)
    )
  );

export const adSettings = (event: TagEvent) => {
  const cookies = cookieSettings(event);
  const own = valueOf(event, "conversion_cookie_prefix");
  const redaction = valueOf(event, "ads_data_redaction");
  const settings: CookieSettings = {
    ...cookies,
    path: event.name === linkerEvent ? cookies.path : "/",
    prefix: isGiven(own) ? textOfValue(own) : cookies.prefix,
  };
  return {
    cookies: settings,
    /** Whether the tag may keep click IDs in cookies. */
    links: valueOf(event, "conversion_linker") !== false,
    passes: isTrue(valueOf(event, "url_passthrough")),
    redacts: redaction !== undefined && redaction !== false,
  };
};

/** What conversions and remarketing repeat. A config command uses its groups itself. */
export const dataFieldsOf = (event: TagEvent) =>
  eventFields(
    event,
    (field) =>
      repeatedNames.has(field) ||
      (field === "groups" && event.name !== "gtag.config")
  );

/** Advertising data needs both signals. */
export const canMeasure = ({ consent }: Pick<Context, "consent">) =>
  consent.allowed("ad_storage", "ad_user_data");

const clickNames = new Set(
  "gclid dclid gbraid wbraid gclaw gcldc gclha gclgf gclgb _gl".split(" ")
);
/** Replace click IDs in an address, as `ads_data_redaction` asks for. */
export const withoutClicks = (url: string) =>
  url.replaceAll(
    /(?<start>[?&#])(?<name>[^=&#]+)=[^&#]*/gu,
    (pair, start: string, name: string) =>
      clickNames.has(parameterName(name)) ? `${start}${name}=0` : pair
  );

/** Hits of Google Ads repeat the developer IDs of the page under an older name. */
export const developerFields = (
  event: TagEvent,
  platform: "be" | "fe" = "be"
) => {
  const ids = developerIds(event);
  return { did: platform === "be" ? ids : undefined, gdid: ids };
};
