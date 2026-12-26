import { sha256Hex } from "@ownside/core/digests";
import { isNumber, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { emailDigest, isDigest, isEmail } from "./contact.js";
import type { Report } from "./diagnostics.js";
import { serialize } from "./payload.js";
import { decodeToken, isUuid, kinds } from "./tokens.js";

/** Snap's short parameter codes and the property names that select them. */
const names = {
  ae: ["is_auto_event"],
  br_id: ["brand_id"],
  c_ip: ["ip_address"],
  c_isp: ["isp"],
  c_mc: ["mobile_carrier"],
  c_type: ["connection_type"],
  cdid: [
    "client_dedup_id",
    "client_dedupe_id",
    "client_deduplication_id",
    "event_id",
  ],
  content_category: [],
  content_ids: [],
  contents: [],
  country: [],
  ct: [],
  d_br: ["device_brand"],
  d_lat: ["limited_ad_tracking"],
  d_lc: ["locale_country"],
  d_ll: ["locale_language"],
  d_md: ["device_model"],
  d_os: ["os_version"],
  d_ot: ["os_type"],
  d_type: ["device_type"],
  d_ua: ["user_agent"],
  db: [],
  du: ["data_use"],
  e_bds: ["brands"],
  e_cs: ["customer_status"],
  e_cur: ["currency"],
  e_desc: ["description"],
  e_dm: ["delivery_method"],
  e_ic: ["item_category"],
  e_iids: ["item_ids", "item_id", "product_id"],
  e_lv: ["level"],
  e_ni: ["number_items"],
  e_pia: ["payment_info_available"],
  e_pr: ["price"],
  e_sm: ["sign_up_method"],
  e_ss: ["search_string"],
  e_su: ["success"],
  e_tid: ["transaction_id"],
  em: [],
  et: ["event_tag"],
  ex_id: ["external_id"],
  fn: [],
  ge: [],
  intg: ["integration"],
  ist: [],
  l_addr: ["geo_address"],
  l_city: ["geo_city"],
  l_gc: ["geo_country"],
  l_gm: ["geo_metro"],
  l_gpc: ["geo_postal_code"],
  l_gr: ["geo_region"],
  l_id: ["lead_id"],
  l_lat: ["lat"],
  l_lng: ["long"],
  l_ls: ["geo_location_source"],
  ln: [],
  num_items: [],
  ph: [],
  pids: ["pixel_id"],
  rt: [],
  sh: ["screen_height"],
  sw: ["screen_width"],
  t: ["test"],
  u_age: ["age"],
  u_c1: ["cookie1", "uuid_c1", "sc_cookie1", "scid"],
  u_em: ["user_email", "email"],
  u_fn: ["firstname"],
  u_gd: ["gender"],
  u_hed: ["user_hashed_email_domain"],
  u_hem: ["user_hashed_email"],
  u_hmai: ["user_hashed_mobile_ad_id"],
  u_hpn: ["user_hashed_phone_number"],
  u_ln: ["lastname"],
  u_mai: ["user_mobile_ad_id"],
  u_pn: ["user_phone_number", "phone_number", "user_phone"],
  u_pnid: ["partner_id"],
  u_ppid: ["partner_provided_id"],
  u_puid: ["user_partner_uid"],
  value: [],
  zp: [],
} as const;
const pairs = Object.entries(names).flatMap(([code, aliases]) =>
  [...aliases, ...(aliases.length ? [] : [code])].map(
    (alias) => [alias, code] as const
  )
);
const exact = new Map<string, string>(pairs);
/** The code of a property in an event rule, which must be spelled exactly. */
export const codeOf = (name: string) => exact.get(name);

/** Names match without regard to case, spaces, hyphens and underscores. */
export const simplify = (name: string) =>
  name.toLowerCase().replaceAll(/[-_\s]/gu, "");
const loose = new Map<string, string>(
  [...pairs, ...Object.keys(names).map((code) => [code, code] as const)].map(
    ([name, code]) => [simplify(name), code]
  )
);

/** The code of a property in a command. */
export const looseCodeOf = (name: string) => loose.get(simplify(name));

/** Alternative spellings that Snap counts. */
const counted = new Set(
  "email phone_number user_phone client_dedupe_id event_id uuid_c1 sc_cookie1 scid item_id product_id partner_provided_id lead_id external_id".split(
    " "
  )
);

type Protection = "age" | "email" | "exact" | "phone" | "text";
/** Codes that identify a person. Their values leave the browser as hashes. */
const personal = new Map<string, { code: string; protection: Protection }>([
  ...["u_em", "u_hem"].map(
    (code) => [code, { code: "u_hem", protection: "email" }] as const
  ),
  ["em", { code: "em", protection: "email" }],
  ...["u_pn", "u_hpn"].map(
    (code) => [code, { code: "u_hpn", protection: "phone" }] as const
  ),
  ["ph", { code: "ph", protection: "phone" }],
  ...["u_mai", "u_hmai"].map(
    (code) => [code, { code: "u_hmai", protection: "exact" }] as const
  ),
  ["u_hed", { code: "u_hed", protection: "exact" }],
  ...["u_age", "db"].map(
    (code) => [code, { code, protection: "age" }] as const
  ),
  ..."u_fn u_ln l_city l_gpc l_gr l_gc fn ln ct zp country"
    .split(" ")
    .map((code) => [code, { code, protection: "text" }] as const),
]);
export const isPersonal = (code: string) => personal.has(code);

/** Snap marks a hash of a malformed value with this prefix. */
const malformed = "FFF";
export const isMalformed = (value: Value) =>
  isText(value) && value.startsWith(malformed);

const protectAge = (code: string, text: string): Fields => {
  if (isDigest(text)) {
    return { [code]: text };
  }
  const age = Math.trunc(Number(/^\s*[+-]?\d+/u.exec(text)?.[0]));
  const digest = sha256Hex(String(age));
  return { [code]: age > 0 && age < 130 ? digest : malformed + digest };
};
const protectText = (
  { code, protection }: { code: string; protection: Protection },
  text: string
): Fields => {
  if (protection === "age") {
    return protectAge(code, text);
  }
  if (isDigest(text)) {
    return { [code]: text };
  }
  switch (protection) {
    case "email": {
      const email = text.trim().toLowerCase();
      return isEmail(email)
        ? {
            [code]: emailDigest(email),
            u_hed: sha256Hex(email.split("@")[1] ?? ""),
          }
        : { [code]: malformed + sha256Hex(email) };
    }
    case "phone": {
      const number = text.trim().toUpperCase().replaceAll(/\W/gu, "");
      return { [code]: sha256Hex(number) };
    }
    case "text": {
      return { [code]: sha256Hex(text.trim().toLowerCase()) };
    }
    default: {
      return { [code]: sha256Hex(text) };
    }
  }
};
/** Hash a value that identifies a person. Values of other codes stay as they are. */
export const protect = (code: string, value: Value): Fields => {
  const target = personal.get(code);
  if (!target || !value) {
    return { [code]: value };
  }
  if (Array.isArray(value)) {
    const items = value.map((item) =>
      item ? protect(code, item)[target.code] : item
    );
    return { [target.code]: items };
  }
  return protectText(
    target,
    isText(value) || isNumber(value) ? String(value) : serialize(value)
  );
};

/** Collect one value as itself and several as a list. */
export const append = (current: Value, item: Value): Value => {
  if (!current) {
    return item;
  }
  return Array.isArray(current) ? [...current, item] : [current, item];
};

const isEncoded = (text: string) =>
  /^(?:[a-z\d+/]{4})*(?:[a-z\d+/]{2}==|[a-z\d+/]{3}=)?$/iu.test(text);
/** Find the click ID in a property that holds either the ID or a Snap token. */
const clickId = (value: Value) => {
  if (!isText(value)) {
    return;
  }
  if (isUuid(value)) {
    return { encoded: false, id: value };
  }
  const item = decodeToken(value).find(({ kind }) => kind === kinds.click);
  return item && { encoded: true, id: item.id, item };
};
export type FoundClick = NonNullable<ReturnType<typeof clickId>>;

/** Translate the properties of a command into the parameters Snap expects. */
export const translate = (
  properties: Fields,
  onClickId: (click: FoundClick) => void,
  report: Report
) => {
  const result: Record<string, Value> = {};
  const note = (kind: string, name: string) => {
    result.an_k = append(result.an_k, kind);
    result.an_v = append(result.an_v, name);
  };
  for (const [name, value] of Object.entries(properties)) {
    const code = looseCodeOf(name);
    if (!isPresent(value) || simplify(name) === "syncmodes") {
      continue;
    }
    if (code) {
      const fields = protect(code, value);
      Object.assign(result, fields);
      if (counted.has(name)) {
        note("pn_al", Object.keys(fields)[0] ?? code);
      }
    } else if (name === "click_id" || name === "sc_click_id") {
      const click = clickId(value);
      if (click) {
        onClickId(click);
      }
      if (click?.encoded) {
        note("pn_cid_scid", name);
      } else if (click && name === "sc_click_id") {
        note("pn_al", name);
      } else if (!click && !(isText(value) && isEncoded(value))) {
        report("TPCID", name);
      }
    } else {
      report("TPFA", name);
    }
  }
  return result;
};

const standard =
  "ACHIEVEMENT_UNLOCKED ADD_BILLING ADD_CART ADD_TO_WISHLIST AD_CLICK AD_VIEW APP_INSTALL APP_OPEN COMPLETE_TUTORIAL CUSTOM_EVENT_1 CUSTOM_EVENT_2 CUSTOM_EVENT_3 CUSTOM_EVENT_4 CUSTOM_EVENT_5 INVITE LEVEL_COMPLETE LIST_VIEW LOGIN PAGE_VIEW PURCHASE RATE RESERVE REMOVE_FROM_CART SAVE SEARCH SHARE SIGN_UP SPENT_CREDITS START_CHECKOUT START_TRIAL SUBSCRIBE VIEW_CART VIEW_CONTENT".split(
    " "
  );
/** Correct the spelling of a standard event. Other names stay as they are. */
export const eventName = (name: string) =>
  standard.find((event) => simplify(event) === simplify(name)) ?? name;
