import { fieldsOf, isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { partners } from "./banner-partners.js";
import type { Partner } from "./banner-types.js";

/** Purposes that a company may pursue without consent, on a legitimate interest. */
export const interestPurposes = [2, 7, 8, 9, 10, 11];
/** AdRoll's own code in the list of companies. */
export const ownKey = "a";

/** The kinds of switches. The names are the class names that AdRoll's banner uses. */
export type Switch =
  | "adroll_checkbox_consent"
  | "adroll_checkbox_consent_li"
  | "adroll_checkbox_purpose"
  | "adroll_checkbox_purpose_li"
  | "adroll_consent_specfeat";

const byKey = new Map(partners.map((partner) => [partner.key, partner]));
const hasInterest = ({ iab }: Partner) => (iab?.interests.length ?? 0) > 0;
const numbers = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);
const isSet = (bits: Value, position: number, fallback: boolean) => {
  const mask = Math.trunc(Number(bits ?? Number.NaN));
  return Number.isNaN(mask)
    ? fallback
    : Math.floor(mask / 2 ** (position - 1)) % 2 === 1;
};
const chosen = (states: Map<string, boolean>) =>
  [...states].filter(([, on]) => on).map(([id]) => Number(id));
const bitsOf = (states: Map<string, boolean>) => {
  let bits = 0;
  for (const position of chosen(states)) {
    bits += 2 ** (position - 1);
  }
  return bits;
};

/**
 * The visitor's detailed choice. It starts from the stored decision. Without one,
 * consent is off and legitimate interests are on.
 */
export const createChoice = (stored: Fields) => {
  const consents = new Map<string, boolean>();
  const interests = new Map<string, boolean>();
  const purposes = new Map<string, boolean>();
  const purposeInterests = new Map<string, boolean>();
  const features = new Map<string, boolean>();
  /** Companies that the visitor switched. Purposes no longer change them. */
  const manual = { consents: new Set<string>(), interests: new Set<string>() };

  const allowed = stored.vendor_consent;
  const claimed = stored.vendor_legitimate_interest;
  for (const partner of partners) {
    const { key } = partner;
    const known = fieldsOf(allowed)[key] === true;
    if (known) {
      consents.set(key, true);
    }
    const interest = hasInterest(partner)
      ? !isFields(claimed) || Boolean(claimed[key])
      : !isFields(allowed) || known;
    if (interest) {
      interests.set(key, true);
    }
  }
  for (const purpose of numbers(11)) {
    if (isSet(stored.purposes_allowed, purpose, false)) {
      purposes.set(String(purpose), true);
    }
  }
  for (const purpose of interestPurposes) {
    if (isSet(stored.purposes_li_transparency, purpose, true)) {
      purposeInterests.set(String(purpose), true);
    }
  }
  for (const feature of numbers(2)) {
    if (isSet(stored.special_feature_opt_ins, feature, false)) {
      features.set(String(feature), true);
    }
  }

  const setConsent = (key: string, on: boolean) => {
    consents.set(key, on);
    const partner = byKey.get(key);
    if (partner && !hasInterest(partner)) {
      interests.set(key, on);
    }
  };
  /** Switch a company and those that work only with it. */
  const switchPartner = (partner: Partner, on: boolean, interest: boolean) => {
    const touched = interest ? manual.interests : manual.consents;
    const required = partner.requires ?? [];
    for (const key of [partner.key, ...required]) {
      touched.add(key);
    }
    const all = [
      ...required,
      ...(partner.requiredBy ? [partner.requiredBy] : []),
      partner.key,
    ];
    for (const key of all) {
      if (interest) {
        interests.set(key, on);
      } else {
        setConsent(key, on);
      }
    }
    return interest || !on ? [] : all;
  };
  /** Allow each company that needs no more than the allowed purposes. */
  const followPurposes = () => {
    const granted = new Set(chosen(purposes));
    const claims = new Set(chosen(purposeInterests));
    for (const { iab, key } of partners) {
      if (iab && iab.purposes.length > 0 && !manual.consents.has(key)) {
        setConsent(
          key,
          iab.purposes.every((purpose) => granted.has(purpose))
        );
      }
      if (iab && iab.interests.length > 0 && !manual.interests.has(key)) {
        interests.set(
          key,
          iab.interests.every((purpose) => claims.has(purpose))
        );
      }
    }
  };
  const states = {
    adroll_checkbox_consent: consents,
    adroll_checkbox_consent_li: interests,
    adroll_checkbox_purpose: purposes,
    adroll_checkbox_purpose_li: purposeInterests,
    adroll_consent_specfeat: features,
  } satisfies Record<Switch, Map<string, boolean>>;

  return {
    /** Whether AdRoll itself is allowed. A selection without it cannot be saved. */
    get allowsAdroll() {
      return consents.get(ownKey) === true;
    },
    isOn: (kind: Switch, id: string) => states[kind].get(id) === true,
    /** The choice as parameters of `/consent/write`. */
    parameters(): [string, number | string][] {
      const keys = new Set([...consents.keys(), ...interests.keys(), ownKey]);
      return [
        // These two fields hold companies that have a number instead of a code. The
        // banner has none, so both are an empty list.
        ["_ic", "AA=="],
        ["_il", "AA=="],
        ["_p", bitsOf(purposes)],
        ["_pl", bitsOf(purposeInterests)],
        ["_sp", 0],
        ["_sf", bitsOf(features)],
        ...[...keys].map((key): [string, number] => [
          key,
          (interests.get(key) ? 2 : 0) + (consents.get(key) ? 1 : 0),
        ]),
      ];
    },
    /** Move a switch. Returns the companies that this allowed. */
    set(kind: Switch, id: string, on: boolean): Partner[] {
      const partner = byKey.get(id);
      if (kind.startsWith("adroll_checkbox_consent")) {
        const allowedKeys = partner
          ? switchPartner(partner, on, kind === "adroll_checkbox_consent_li")
          : [];
        return allowedKeys.flatMap((key) => byKey.get(key) ?? []);
      }
      states[kind].set(id, on);
      if (kind !== "adroll_consent_specfeat") {
        followPurposes();
      }
      return [];
    },
  };
};
export type Choice = ReturnType<typeof createChoice>;

/** The numbers of all listed companies as ranges, such as "1-3.6". */
export const displayedPartners = () => {
  const ranges: [number, number][] = [];
  const ids = partners.map(({ id }) => id).toSorted((one, two) => one - two);
  for (const id of ids) {
    const last = ranges.at(-1);
    if (last && last[1] === id - 1) {
      last[1] = id;
    } else {
      ranges.push([id, id]);
    }
  }
  return ranges
    .map(([first, last]) => (first === last ? `${first}` : `${first}-${last}`))
    .join(".");
};
