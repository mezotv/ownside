import { sha256Hex } from "@ownside/core/digests";

import type { UetFields, UetValue } from "./types.js";

/** Query parameters, already percent-encoded where the protocol requires it. */
export type Wire = Map<string, string>;

export class UetError extends Error {
  override readonly name = "UetError";
}
const reject = (message: string): never => {
  throw new UetError(message);
};

export const isText = (value: UetValue): value is string =>
  value === String(value);
export const isFields = (value: UetValue): value is UetFields =>
  value instanceof Object && !Array.isArray(value);
const present = (value: UetValue) => value !== undefined && value !== null;

type Check =
  | "amount"
  | "contact"
  | "count"
  | "currency"
  | "date"
  | "flag"
  | "identity"
  | "list"
  | "nights"
  | "text";
const names: Record<Check, string> = {
  amount:
    "event_value ecomm_totalvalue revenue_value shipping tax hct_base_price hct_total_price travel_totalvalue flight_totalvalue items.price items.quantity",
  contact: "pid",
  count: "checkout_step items.list_position",
  currency: "currency",
  date: "hct_checkin_date hct_checkout_date travel_startdate travel_enddate flight_startdate flight_enddate",
  flag: "new_customer",
  identity: "pid.em pid.email pid.ph pid.phone_number",
  list: "items promotions",
  nights: "hct_length_of_stay",
  text: "event_action event_category event_label event_id page_title page_location page_path ecomm_prodid ecomm_category ecomm_query ecomm_exp hct_booking_xref hct_partner_hotel_id travel_destid travel_originid flight_destid flight_originid affiliation brs_response_id checkout_option content_id content_type coupon description fatal method name screen_name search_term transaction_id rep vid tpp gtm_tag_source items.brand items.category items.creative_name items.creative_slot items.id items.list_name items.location_id items.name items.variant promotions.creative_name promotions.creative_slot promotions.id promotions.name",
};
const wireNames = new Map([
  ["event_action", "ea"],
  ["event_category", "ec"],
  ["event_label", "el"],
  ["event_value", "ev"],
  ["ecomm_prodid", "prodid"],
  ["ecomm_pagetype", "pagetype"],
  ["currency", "gc"],
  ["revenue_value", "gv"],
  ["new_customer", "nca"],
  ["pid.email", "em"],
  ["pid.phone_number", "ph"],
]);
const retailPages =
  "home searchresults category product cart purchase other".split(" ");
const travelPages =
  "home searchresults offerdetail conversionintent conversion cancel other".split(
    " "
  );
const choices = new Map([
  ["ecomm_pagetype", retailPages],
  ["hct_pagetype", [...travelPages, "property", "cart", "purchase"]],
  ["travel_pagetype", travelPages],
  [
    "flight_pagetype",
    "home searchresults offerdetail cart purchase cancel other".split(" "),
  ],
]);
const checks = new Map<string, Check>();
for (const [check, list] of Object.entries(names)) {
  for (const name of list.split(" ")) {
    // SAFETY: Every key of `names` is a Check by its declared type.
    checks.set(name, check as Check);
  }
}
export const isKnown = (name: string) => checks.has(name) || choices.has(name);

const commerce = ["revenue_value", "currency", "items"];
const receipt = ["transaction_id", "revenue_value", "currency"];
const inherited = new Map([
  ["add_payment_info", []],
  ["add_to_cart", commerce],
  ["add_to_wishlist", commerce],
  ["begin_checkout", [...commerce, "coupon"]],
  [
    "checkout_progress",
    [...commerce, "coupon", "checkout_step", "checkout_option"],
  ],
  ["exception", ["description", "fatal"]],
  ["generate_lead", receipt],
  ["login", ["method"]],
  [
    "page_view",
    "page_title page_location page_path rep tpp gtm_tag_source pid".split(" "),
  ],
  ["purchase", [...receipt, "tax", "shipping", "items", "coupon"]],
  ["refund", [...receipt, "tax", "shipping", "items"]],
  ["remove_from_cart", commerce],
  ["screen_view", ["screen_name"]],
  ["search", ["search_term"]],
  ["select_content", ["items", "promotions", "content_type", "content_id"]],
  ["set_checkout_option", ["checkout_step", "checkout_option"]],
  ["share", ["method", "content_type", "content_id"]],
  ["sign_up", ["method"]],
  ["view_item", ["items"]],
  ["view_item_list", ["items"]],
  ["view_promotion", ["promotions"]],
  ["view_search_results", ["search_term"]],
]);
/** Page-level values an event picks up when it does not supply its own. */
export const inheritedNames = (action: string) => inherited.get(action);

const limit = 999_999_999_999;
export const amount = (
  name: string,
  value: UetValue,
  digits = 3,
  maximum = limit
) => {
  const text = String(value).replaceAll(",", "");
  const parsed = text.trim() ? Number(text) : Number.NaN;
  if (Number.isNaN(parsed) || (digits === 0 && !Number.isInteger(parsed))) {
    reject(`${name} should be ${digits === 0 ? "an integer" : "a number"}`);
  }
  if (parsed > maximum) {
    reject(`${name} cannot be greater than ${maximum}`);
  }
  if (parsed < 0) {
    reject(`${name} cannot be less than 0`);
  }
  const rounded = Number(parsed.toFixed(digits));
  return String(rounded);
};
export const currencyCode = (value: UetValue, message: string) => {
  const code = String(value ?? "");
  return /^[a-z]{3}$/iu.test(code) ? code : reject(message);
};

const digest = /^[a-f\d]{64}$/u;
const email = (value: string) => {
  const [name, domain, ...rest] = value.split("@");
  if (name === undefined || domain === undefined || rest.length) {
    return "";
  }
  const base = name.trim().split("+")[0]?.replaceAll(".", "") ?? "";
  return sha256Hex(`${base}@${domain.trim()}`);
};
const phone = (value: string) => {
  const compact = value.replaceAll(/[-() \t]/gu, "");
  const number = compact.startsWith("+") ? compact : `+${compact}`;
  return /^\+\d{11,15}$/u.test(number) ? sha256Hex(number) : "";
};
/** Normalize and hash one contact value. A supplied digest passes unchanged. */
export const contactDigest = (name: string, raw: UetValue) => {
  const value = String(raw).trim().toLowerCase();
  if (!value || digest.test(value)) {
    return value;
  }
  return name.startsWith("em") ? email(value) : phone(value);
};

const flag = (value: UetValue) => {
  if (Number.isFinite(value)) {
    return value === 0 ? "0" : "1";
  }
  const text = String(value).toLowerCase().trim();
  if (text === "true" || text === "1") {
    return "1";
  }
  return text === "false" || text === "0" ? "0" : "";
};

type Report = (message: string) => void;
export const serialize = (fields: Iterable<[string, string]>) =>
  Array.from(fields, ([name, value]) => `${name}=${value}`).join("&");

const plain = (name: string, value: UetValue) => {
  const permitted = choices.get(name);
  if (!permitted) {
    return String(value);
  }
  const choice = String(value).toLowerCase();
  return !choice || permitted.includes(choice)
    ? choice
    : reject(`${name} value must be one of the allowed values`);
};
const scalar = (check: Check | undefined, name: string, value: UetValue) => {
  switch (check) {
    case "amount": {
      return amount(name, value);
    }
    case "count": {
      return amount(name, value, 0);
    }
    case "nights": {
      return amount(name, value, 0, 30);
    }
    case "currency": {
      return currencyCode(
        value,
        `${name} value must be ISO standard currency code`
      );
    }
    case "date": {
      const date = String(value);
      return /^\d{4}-\d{2}-\d{2}$/u.test(date)
        ? date
        : reject(`${name} value must be in YYYY-MM-DD date format`);
    }
    case "flag": {
      return flag(value);
    }
    case "identity": {
      return contactDigest(name, value);
    }
    default: {
      return plain(name, value);
    }
  }
};

const productId = (value: UetValue) => {
  const text = String(value ?? "");
  return text && text.length <= 50 && !Array.isArray(value)
    ? encodeURIComponent(text)
    : reject("The prodid value must be within 1 to 50 characters.");
};
export const productIds = (value: UetValue) => {
  if (!Array.isArray(value)) {
    return productId(value);
  }
  const ids = value.filter(present);
  return ids.length ? ids.map(productId).join(",") : productId(null);
};

/** Validate the documented fields, drop the rest, and rename them for the wire. */
export const eventFields = (
  input: UetFields,
  report: Report,
  prefix = ""
): Wire => {
  const nested = (name: string, value: UetFields) =>
    serialize(eventFields(value, report, `${name}.`));
  const convert = (name: string, value: UetValue) => {
    const check = checks.get(prefix + name);
    if (check === "contact") {
      if (isFields(value)) {
        return nested(name, value);
      }
      report(`${name} must be an object with 1+ elements`);
      return "";
    }
    if (check === "list") {
      return Array.isArray(value) && value.length
        ? value
            .map((entry: UetValue) =>
              isFields(entry) ? nested(name, entry) : String(entry ?? "")
            )
            .join(",")
        : reject(`${name} must be an array with 1+ elements`);
    }
    return name === "ecomm_prodid" && value !== ""
      ? productIds(value)
      : scalar(check, name, value);
  };
  const wire: Wire = new Map();
  for (const [name, value] of Object.entries(input)) {
    if (!isKnown(prefix + name) || !present(value)) {
      continue;
    }
    const text = convert(name, value);
    if (text) {
      wire.set(wireNames.get(prefix + name) ?? name, encodeURIComponent(text));
    }
  }
  return wire;
};

export const retailPage = (value: UetValue) => {
  const page = String(value).toLowerCase();
  return retailPages.includes(page)
    ? page
    : reject(`Invalid pagetype value: ${page}`);
};

const hotel =
  "hct_base_price hct_booking_xref hct_pagetype hct_checkin_date hct_checkout_date hct_length_of_stay hct_partner_hotel_id".split(
    " "
  );
const requirePageType = (wire: Wire) => {
  if (wire.has("prodid") && !wire.has("pagetype")) {
    reject(
      "The pagetype parameter is required when you include the prodid parameter."
    );
  }
};

/** Rules that span several fields of a named event. */
export const checkEvent = (wire: Wire) => {
  requirePageType(wire);
  const total = wire.get("ecomm_totalvalue");
  if (
    wire.get("pagetype") === "purchase" &&
    wire.get("ea") === "purchase" &&
    total !== undefined &&
    !wire.has("gv")
  ) {
    wire.set("gv", total);
  }
  if (
    hotel.some((name) => wire.has(name)) &&
    !(wire.has("hct_total_price") && wire.has("gc"))
  ) {
    reject(
      "The hotel total price (hct_total_price) and currency parameters are required when you include other hotel parameters."
    );
  }
  if (wire.has("hct_total_price") && wire.has("gv")) {
    reject(
      "The variable revenue parameter (revenue_value) cannot be sent when you include other hotel parameters."
    );
  }
  return wire;
};

const legacyAliases = new Map([
  ["ecomm_prodid", "prodid"],
  ["ecomm_pagetype", "pagetype"],
]);
const legacyNames = new Set([
  "ec",
  "el",
  "ev",
  "ea",
  "gv",
  "gc",
  "prodid",
  "pagetype",
]);
export const isLegacy = (input: UetFields) =>
  Object.keys(input).some((name) => legacyNames.has(name));
const legacyExtra = new Set(["ecomm_prodid", "ecomm_pagetype", "rep", "pid"]);

/** Convert the older single-object format. Its text fields are only partly escaped. */
export const legacyFields = (
  input: UetFields,
  report: Report,
  pageLoad: boolean
): Wire => {
  const wire: Wire = new Map();
  const add = (name: string, value: UetValue) => {
    switch (name) {
      case "ev":
      case "gv": {
        wire.set(name, amount(name, value));
        break;
      }
      case "gc": {
        const message = "gc value must be ISO standard currency code";
        wire.set(name, currencyCode(value, message));
        break;
      }
      case "ec":
      case "ea":
      case "el": {
        const text = String(value);
        const partial = text.replaceAll("&", "%26").replaceAll("#", "%23");
        const encoded = encodeURIComponent(text);
        wire.set(name, partial);
        if (partial !== encoded) {
          wire.set(`${name}2`, encoded);
        }
        break;
      }
      case "pid": {
        const contact = eventFields({ pid: value }, report).get("pid");
        if (contact) {
          wire.set(name, contact);
        }
        break;
      }
      case "pagetype": {
        if (value !== "") {
          wire.set(name, retailPage(value));
        }
        break;
      }
      case "prodid": {
        if (value !== "") {
          wire.set(name, productIds(value));
        }
        break;
      }
      default: {
        wire.set(name, String(value));
      }
    }
  };
  for (const [name, value] of Object.entries(input)) {
    const allowed = pageLoad
      ? name === "rep" || name === "pid"
      : legacyNames.has(name) || legacyExtra.has(name);
    if (!allowed) {
      reject(`Invalid data: Key Name: ${name}`);
    }
    if (present(value)) {
      add(legacyAliases.get(name) ?? name, value);
    }
  }
  requirePageType(wire);
  return wire;
};
