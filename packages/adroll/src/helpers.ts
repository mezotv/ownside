import { md5Hex, sha256Hex } from "@ownside/core/digests";
import { isFields, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { createAdTags } from "./ad-tags.js";
import {
  addParameter,
  extendAddress,
  hasParameter,
  joinPairs,
  parseAddress,
  queryOf,
  readParameter,
} from "./addresses.js";
import { decodeGpp, gppFromTcf } from "./consent-string.js";
import { currentConsent, saveConsent } from "./consent.js";
import { isEmail, isMd5 } from "./identity.js";
import { matchCodeOf } from "./partners.js";
import { isCardNumber } from "./redaction.js";
import type { Run } from "./run.js";
import type { AdrollGlobals, ConsentRecord } from "./types.js";
import { cookiesWork, deleteCookie, setCookie } from "./visitor.js";

const paramsCookie = "__adroll_consent_params";
const longest = 300;
const productEvents = new Set([
  "productView",
  "addToCart",
  "cartView",
  "purchase",
  "productListView",
]);
const ownServers = new Set(["d.adroll.com", "ipv4.d.adroll.com"]);

/** A country and region as a pair, as text such as "US|California", or as named fields. */
export type Place =
  | readonly string[]
  | { country_code?: string; region_name?: string };

/** AdRoll writes cookies with `escape`, which other decoders reject. */
const cookieValue = (name: string) => {
  const entry = document.cookie
    .split("; ")
    .find((text) => text.startsWith(`${name}=`));
  return unescape(entry?.slice(name.length + 1) ?? "") || null;
};
const searchWords = () => {
  const { host, queryKey } = parseAddress(document.referrer);
  return host.includes("www.google.") || host.includes("bing.com")
    ? (queryKey.q ?? "").slice(0, longest)
    : "";
};

/** Functions of `window.__adroll` that need no running pixel. */
const plainHelpers = {
  add_param_to_url: addParameter,
  buildurl: extendAddress,
  clear_consent_params: () => deleteCookie(paramsCookie),
  closest: (node: Element, selector: string) =>
    selector ? node.closest(selector) : null,
  cookieEnabled: cookiesWork,
  del: (name: string) => deleteCookie(name),
  endswith: (text: string, end: string) => text.endsWith(end),
  extract_query_param: readParameter,
  get: cookieValue,
  get_consent_params: () => cookieValue(paramsCookie),
  /** The visits of `__ar_v4`, as text such as "ADVERTISER:3|PIXEL:3". */
  get_eids: () =>
    (cookieValue("__ar_v4") ?? "")
      .split("|")
      .filter(Boolean)
      .toReversed()
      .map((entry) => {
        const [name, , count] = entry.split(":");
        return `${name}:${count ?? ""}`;
      })
      .join("|"),
  get_keywords: searchWords,
  gpp_decode_string: decodeGpp,
  gpp_from_tcfstr: (text?: string | null) => gppFromTcf(text) ?? null,
  has_param_in_url: hasParameter,
  includes: (text: string, part: string) => text.includes(part),
  is_already_hashed: isMd5,
  is_email_valid: isEmail,
  is_luhn: (text: Value) => isText(text) && isCardNumber(text),
  is_product_event: (event: string) => productEvents.has(event),
  md5: md5Hex,
  normalize_var: (value: Value, encoded = false) => {
    const text = value
      ? String(value).slice(0, longest).replaceAll(",", ".")
      : "";
    return encoded ? escape(text) : text;
  },
  object_to_querystring: (values: Value) =>
    isFields(values) ? queryOf(values) : null,
  parseUri: parseAddress,
  save_first_party_consent: (data?: ConsentRecord | null) =>
    saveConsent(data ?? {}),
  serialize: joinPairs,
  set: (name: string, value: string, hours?: number, domain?: string) =>
    setCookie(name, value, hours, domain),
  set_consent_params: (query: string) => setCookie(paramsCookie, query),
  sha256: sha256Hex,
  startswith: (text: string, start: string) => text.startsWith(start),
};

export interface HelperOptions {
  globals: AdrollGlobals;
  /** The running pixel, if consent lets it run. */
  run: () => Run | undefined;
}
/** The helper functions of `window.__adroll`. */
export const createHelpers = ({ globals, run }: HelperOptions) => {
  const isPlace = (place?: Place | null) => {
    const here = globals.__adroll_consent_data?.ipgeo ?? {};
    if (!place) {
      return false;
    }
    const [country, region] =
      "length" in place ? place : [place.country_code, place.region_name];
    return (
      country === here.country_code && (!region || region === here.region_name)
    );
  };
  const isInAny = (places: readonly string[]) =>
    places.some((place) => isPlace(place.split("|")));
  const addPartnerId = (address: string) => {
    const id = globals.adroll_tpc;
    return !address ||
      !id ||
      (hasParameter(address, "adroll_tpc") &&
        parseAddress(address).host !== "d.adroll.com")
      ? address
      : addParameter(address, `adroll_tpc=${encodeURIComponent(id)}`);
  };
  return {
    ...plainHelpers,
    ...createAdTags(globals),
    add_consent_to_url: (address: string) => {
      const active = run();
      const consent =
        active && address ? currentConsent(active.state)?.arconsent : null;
      const { authority } = parseAddress(address);
      return !consent ||
        hasParameter(address, "_arc") ||
        (authority && !ownServers.has(authority))
        ? address
        : addParameter(address, `_arc=${encodeURIComponent(consent)}`);
    },
    add_fpc_to_url: (address: string, always = false) => {
      const id = run()?.visitor.read();
      const { host, queryKey } = parseAddress(address);
      if (
        !address ||
        !id ||
        (!always && (queryKey.adroll_fpc || !ownServers.has(host)))
      ) {
        return address;
      }
      const agent = md5Hex(navigator.userAgent.toLowerCase()).slice(0, 8);
      return addParameter(
        addParameter(address, `adroll_fpc=${encodeURIComponent(id)}`),
        `af0=${agent}`
      );
    },
    add_tpc_to_url: addPartnerId,
    /** Send a saved choice to AdRoll. Needs `consentServer`. */
    call_consent_write: (query: string) => run()?.writeConsent(query),
    check_ipgeo: isPlace,
    /** Whether all partners are allowed, and the visitor is in the right place. */
    check_snippet_allowed: (
      partners?: readonly string[],
      places: readonly string[] = [],
      excluded: readonly string[] = []
    ) =>
      (partners ?? []).every((partner) => run()?.allows(partner) === true) &&
      (places.length === 0 || isInAny(places)) &&
      !isInAny(excluded),
    get_adroll_sid: () =>
      readParameter("_s", cookieValue(paramsCookie) ?? "") ||
      globals.adroll_sid,
    get_first_party_consent: () => {
      const active = run();
      return active ? currentConsent(active.state) : null;
    },
    get_version: () => globals.adroll_version ?? "2.0",
    /**
     * Request an image. Unlike the original, it does not return the element, and it
     * sends no match for a partner that the visitor did not allow.
     */
    imgRequest: (address: string) => {
      const active = run();
      const code = matchCodeOf(address);
      if (code === undefined || active?.allowsMatch(code)) {
        active?.network.image(addPartnerId(address));
      }
    },
    is_suspended: () => globals.__adroll_data_suspended !== undefined,
    /** Show the consent banner. Needs `consentServer`. */
    load_consent_banner: () => {
      const active = run();
      active?.track(active.showBanner());
    },
    set_suspended: () => run()?.state.set("__adroll_data_suspended", true),
  };
};
