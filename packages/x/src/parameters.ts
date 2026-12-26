import { hashUnlessDigest } from "@ownside/core/crypto";

export interface XPixelContent {
  content_id: string;
  content_name?: string;
  content_type?: string;
  content_price?: number;
  content_group_id?: string;
  num_items?: number;
}

type Value =
  | string
  | number
  | boolean
  | readonly string[]
  | readonly XPixelContent[]
  | null;
export interface XPixelEvent {
  [key: string]: Value | undefined;
  value?: number | string;
  currency?: string;
  conversion_id?: string;
  search_string?: string;
  description?: string;
  status?: "started" | "completed";
  contents?: readonly XPixelContent[];
  content_ids?: readonly string[];
  num_items?: number;
  partner_id?: string;
  twclid?: string;
  page_location?: string;
  hide_page_location?: boolean;
  restricted_data_use?: string;
  email_address?: string;
  phone_number?: string;
  external_id?: string;
  first_name?: string;
  last_name?: string;
}

export const VERSION = "2.4.15";
const hashed = new Set([
  "email_address",
  "phone_number",
  "first_name",
  "last_name",
  "external_id",
]);
const common = new Set([
  ...hashed,
  "page_location",
  "hide_page_location",
  "bci",
  "eci",
  "event_id",
  "event",
  "events",
  "oct_p_id",
  "p_id",
  "p_user_id",
  "pl_id",
  "restricted_data_use",
  "tw_ch_fvl",
  "tw_ch_model",
  "tw_ch_pv",
  "tw_clid_src",
  "twclid",
  "tw_document_href",
  "tw_document_referrer",
  "tw_engaged_ms",
  "tw_iframe_status",
  "tw_session_id",
  "tw_session_count",
  "tw_session_start",
  "tw_order_quantity",
  "tw_sale_amount",
  "tw_product_id",
  "txn_id",
  "type",
  "version",
]);
export const hash = hashUnlessDigest;
export type EmailMode = "normalize" | "verbatim";
export const encode = async function encode(
  params: XPixelEvent,
  emailMode: EmailMode = "normalize"
) {
  const entries = Object.entries(params).filter(
    ([, value]) => value !== undefined
  );
  const encoded = await Promise.all(
    entries.map(async ([key, field]) => {
      const name = key.trim().toLowerCase();
      let value =
        // trackPid encodes its own products. Config keeps the nested JSON in event
        // and also serializes the account-level copy with String.
        name === "contents" && Array.isArray(field) && params.eci === 1
          ? JSON.stringify(field)
          : String(field);
      if (hashed.has(name)) {
        if (field === null || !value.trim()) {
          return "";
        }
        if (
          name === "first_name" ||
          name === "last_name" ||
          (name === "email_address" && emailMode === "normalize")
        ) {
          value = value.trim().toLowerCase();
        }
        try {
          value = await hash(value);
        } catch {
          // Keep unrelated event fields when Web Crypto is unavailable.
          return "";
        }
      }
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
  );
  // oxlint-disable-next-line unicorn/no-array-sort -- filter allocates a new array and ES2022 lacks toSorted.
  return encoded.filter(Boolean).sort().join("&");
};

export const legacyFields = function legacyFields(
  data: XPixelEvent
): XPixelEvent {
  const fields = new Map(
    Object.entries(data).map(([key, value]) => [key.toLowerCase(), value])
  );
  const result: XPixelEvent = {
    tw_order_quantity:
      fields.get("num_items") ?? fields.get("tw_order_quantity") ?? 0,
    tw_sale_amount: fields.get("value") ?? fields.get("tw_sale_amount") ?? 0,
  };
  const ids = fields.get("content_ids");
  if (Array.isArray(ids)) {
    result.tw_product_id = ids.at(0);
  }
  if (fields.has("partner_id")) {
    result.oct_p_id = fields.get("partner_id");
  }
  return result;
};

export const eventFields = function eventFields(
  data: XPixelEvent,
  name?: string
): XPixelEvent {
  const fields = Object.entries(data);
  const metadata = Object.fromEntries(
    fields.filter(([key]) => !common.has(key.trim().toLowerCase()))
  );
  const outer = Object.fromEntries(
    fields.filter(([key]) => common.has(key.trim().toLowerCase()))
  );
  if (name) {
    return {
      ...outer,
      events: JSON.stringify([[name.trim().toLowerCase(), metadata]]),
    };
  }
  return { ...outer, event: JSON.stringify(metadata) };
};

export const accountId = function accountId(eventId: string) {
  const [prefix, id, code, extra] = eventId.toLowerCase().split("-");
  return prefix === "tw" && id && code && extra === undefined ? id : "";
};
