import { readCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isFlag,
  isText,
  listOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { PageState } from "./page.js";
import { allowsPartner } from "./partners.js";
import type { ConsentDecision, ConsentRecord, Permission } from "./types.js";
import { deleteCookie, forgetCookie, setCookie } from "./visitor.js";

const consentKey = "__adroll_consent_data";
const consentCookie = "__adroll_consent";

const permission = (value: Value): Permission => {
  if (isFlag(value)) {
    return value;
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, granted]) => [name, granted === true])
      )
    : null;
};
const record = (value: Value): ConsentRecord => {
  const data = fieldsOf(value);
  const place = fieldsOf(data.ipgeo);
  const country = textOf(place.country_code);
  const region = textOf(place.region_name);
  return {
    ...data,
    arconsent: textOf(data.arconsent) ?? null,
    banner: textOf(data.banner) ?? null,
    etld: textOf(data.etld) ?? null,
    euconsent: textOf(data.euconsent) ?? null,
    eucookie: isFields(data.eucookie) ? data.eucookie : null,
    gppconsent: textOf(data.gppconsent) ?? null,
    ipgeo: {
      ...(country && { country_code: country }),
      ...(region && { region_name: region }),
    },
    isipv6: data.isipv6 === true,
    max_vendor_id: Number(data.max_vendor_id ?? 0),
    networks: listOf(data.networks).filter(isText),
  };
};

/**
 * Read the answer of `/consent/check`. It is a script with an experiment list and one
 * `set_consent` call. Only their JSON arguments are parsed; nothing is executed.
 */
export const parseConsentReply = (
  text: string
): ConsentDecision | undefined => {
  const experiments = /adroll_exp_list\s*=\s*(?<list>\[[^\]]*\])/u.exec(text)
    ?.groups?.list;
  const call = /\.set_consent\((?<list>[\s\S]*)\)\s*;?\s*$/u.exec(text)?.groups
    ?.list;
  if (call === undefined) {
    return;
  }
  const parsed = parseValue(`[${call}]`);
  if (!Array.isArray(parsed)) {
    return;
  }
  const [allowed, shown, gdpr, visitorCountry, advertiserCountry, data] =
    parsed;
  return {
    advertiserCountry: textOf(advertiserCountry) ?? "",
    allowed: permission(allowed),
    data: record(data),
    experiments: listOf(parseValue(experiments)).filter(isText),
    gdpr: gdpr === true,
    ...(shown === true && { showBanner: true }),
    visitorCountry: textOf(visitorCountry) ?? "",
  };
};

/** Whether the pixel as a whole may run. */
export const mayTrack = (allowed: Permission | undefined) =>
  allowed === true || (isFields(allowed) && allowed.a === true);

/** Whether a decision other than a refusal was made. */
export const isDecided = (allowed: Permission) =>
  allowed !== null &&
  allowed !== false &&
  !(isFields(allowed) && allowed.a === false);

/**
 * Whether a choice for `/consent/write` refuses AdRoll itself: everything at once, or
 * AdRoll in the list of companies.
 */
export const isRefusal = (query: string) => {
  const values = new URLSearchParams(query);
  return values.get("_c") === "0" || /^[02]$/u.test(values.get("a") ?? "");
};
/** What stays of a decision about partners after the visitor selects some of them. */
export const narrowConsent = (
  allowed: Permission,
  query: string
): Permission => {
  const kept = [...new URLSearchParams(query)].filter(
    ([name, value]) => !name.startsWith("_") && Number(value) % 2 === 1
  );
  return Object.fromEntries(
    kept.map(([name]) => [name, allowsPartner(allowed, name)])
  );
};
/** A record that grants nothing, for the time until AdRoll has answered. */
export const withoutGrants = ({
  etld = null,
  ipgeo = null,
  max_vendor_id: highest = 0,
  networks = [],
}: ConsentRecord): ConsentRecord => ({
  etld,
  eucookie: {
    purposes_allowed: 0,
    purposes_li_transparency: 0,
    special_feature_opt_ins: 0,
    vendor_consent: {},
    vendor_legitimate_interest: {},
  },
  ipgeo,
  max_vendor_id: highest,
  networks,
});

export const saveConsent = ({ arconsent, etld, euconsent }: ConsentRecord) => {
  if (!arconsent && !euconsent) {
    return;
  }
  if (arconsent) {
    if (etld) {
      deleteCookie(consentCookie);
    }
    setCookie(consentCookie, arconsent, 8760, etld ?? undefined);
  }
  writeStorage(
    "localStorage",
    consentKey,
    JSON.stringify({ arconsent, euconsent })
  );
};
export const forgetConsent = () => {
  forgetCookie(consentCookie);
  writeStorage("localStorage", consentKey, null);
};

/** The consent record of this page, or what an earlier page saved. */
export const currentConsent = (state: PageState) => {
  const known = state.globals.__adroll_consent_data;
  if (known !== undefined) {
    return known;
  }
  const saved = parseFields(readStorage("localStorage", consentKey));
  const cookie = readCookie(consentCookie);
  const found =
    saved || cookie
      ? {
          arconsent: cookie || (textOf(saved?.arconsent) ?? null),
          euconsent: textOf(saved?.euconsent) ?? null,
        }
      : null;
  state.set("__adroll_consent_data", found);
  return found;
};

const identifiers = (names: string[]) => `,${names.join(",")},`;
type Lists = Record<"denied" | "granted" | "unknown", string[]>;
const lists = (): Lists => ({ denied: [], granted: [], unknown: [] });
const kind = (granted: Value): keyof Lists => {
  if (granted === true) {
    return "granted";
  }
  return granted === false ? "denied" : "unknown";
};
const label = (name: number | string) =>
  Number.isNaN(Number(name)) ? `c:${name}` : `tcf:${name}`;

const purposesOf = (allowed: Permission, cookie: Fields) => {
  const bits = Number(cookie.purposes_allowed ?? 0);
  const purposes = lists();
  for (let purpose = 1; purpose <= 24; purpose += 1) {
    const granted = isFlag(allowed)
      ? allowed
      : Math.floor(bits / 2 ** (purpose - 1)) % 2 === 1;
    purposes[kind(granted)].push(String(purpose));
  }
  return purposes;
};
const vendorsOf = (
  allowed: Permission,
  cookie: Fields,
  { max_vendor_id: highest = 0, networks = [] }: ConsentRecord
) => {
  const last = Number(cookie.max_vendor_id ?? 0) || highest;
  const applied = lists();
  const raw = lists();
  if (isFlag(allowed)) {
    for (const network of networks) {
      applied[kind(allowed)].push(label(network));
    }
    for (let vendor = 1; vendor < last; vendor += 1) {
      applied[kind(allowed)].push(label(vendor));
      raw[kind(allowed)].push(label(vendor));
    }
    return { applied, raw };
  }
  for (const [network, granted] of Object.entries(allowed ?? {})) {
    applied[kind(granted)].push(label(network));
  }
  const decisions = fieldsOf(cookie.vendor_consent);
  for (let vendor = 1; vendor <= last; vendor += 1) {
    raw[kind(decisions[vendor])].push(label(vendor));
  }
  return { applied, raw };
};

/** Tell Google Tag Manager which partners and purposes the visitor accepted. */
export const announceConsent = ({ globals }: PageState, event: string) => {
  const data = globals.__adroll_consent_data ?? {};
  const allowed = globals.__adroll_consent ?? null;
  const cookie = data.eucookie ?? {};
  const purposes = purposesOf(allowed, cookie);
  const { applied, raw } = vendorsOf(allowed, cookie, data);
  globals.dataLayer?.push({
    event,
    nextrollPurposesConsent: identifiers(purposes.granted),
    nextrollPurposesConsentDenied: identifiers(purposes.denied),
    nextrollPurposesConsentUnknown: null,
    nextrollVendorsConsent: identifiers(applied.granted),
    nextrollVendorsConsentDenied: identifiers(applied.denied),
    nextrollVendorsConsentUnknown: identifiers(applied.unknown),
    nextrollVendorsRawConsent: identifiers(raw.granted),
    nextrollVendorsRawConsentDenied: identifiers(raw.denied),
    nextrollVendorsRawConsentUnknown: identifiers(raw.unknown),
    nextrollgdpr: globals.__adroll_consent_is_gdpr,
    nextrolliab: data.euconsent,
  });
};
