import { isSha256 } from "@ownside/core/crypto";
import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { reasons } from "./contacts.js";
import type { FoundContact } from "./contacts.js";
import { encodeText, webSafe } from "./encoding.js";

/** Read from the page, given by the page, or read from where the account says. */
export type Mode = "a" | "c" | "m";

export interface Detail {
  hashed: boolean;
  /** The short protocol name, with the number of the address. */
  key: string;
  location?: string;
  mode: Mode;
  normalize: (text: string) => string;
  reason?: number;
  selector?: string;
  text: string;
}

/** What is known about the visitor, before it is normalized and hashed. */
export interface KnownUser {
  details: readonly Detail[];
  mode: Mode;
}
export interface MatchedUser {
  /** The identifiers. */
  em: string;
  /** How each identifier was found and how long it was. */
  emd: string;
  mode: Mode;
}

const invalid = "e0";
const symbols = /[0-9`~!@#$%^&*()_\-+=:;<>,.?|/\\[\]]/gu;

export const normalizeEmail = (text: string) => {
  const [name = "", domain = "", extra] = text.toLowerCase().split("@");
  const local = /^(?:gmail|googlemail)\./u.test(domain)
    ? name.replaceAll(".", "")
    : name;
  const address = `${local}@${domain}`;
  return extra === undefined && /^\S+@\S+\.\S+$/u.test(address)
    ? address
    : invalid;
};
export const normalizePhone = (text: string) => {
  const digits = text.replaceAll(/[\s\-()/.]/gu, "");
  const phone = digits.startsWith("+") ? digits : `+${digits}`;
  return /^\+\d{10,15}$/u.test(phone) ? phone : invalid;
};
const normalizePlace = (text: string) =>
  text.replaceAll(symbols, "").toLowerCase().trim();
export const normalizeName = (text: string) =>
  normalizePlace(text.replaceAll(/\s/gu, ""));
const normalizeCode = (text: string) => text.replaceAll(/[.~]/gu, "");

interface Rule {
  digest?: string;
  key: string;
  name: string;
  normalize: (text: string) => string;
}
const contactRules: Rule[] = [
  {
    digest: "sha256_email_address",
    key: "em",
    name: "email",
    normalize: normalizeEmail,
  },
  {
    digest: "sha256_phone_number",
    key: "pn",
    name: "phone_number",
    normalize: normalizePhone,
  },
];
const nameRules: Rule[] = [
  {
    digest: "sha256_first_name",
    key: "fn",
    name: "first_name",
    normalize: normalizeName,
  },
  {
    digest: "sha256_last_name",
    key: "ln",
    name: "last_name",
    normalize: normalizeName,
  },
];
const placeRules: Rule[] = [
  {
    digest: "sha256_street",
    key: "sa",
    name: "street",
    normalize: normalizePlace,
  },
  { key: "ct", name: "city", normalize: normalizePlace },
  { key: "pc", name: "postal_code", normalize: normalizeCode },
  { key: "rg", name: "region", normalize: normalizePlace },
  { key: "co", name: "country", normalize: normalizeCode },
];
const readable = /^(?:ct|pc|rg|co)/u;

const listOfInput = (value: Value) => {
  const list = Array.isArray(value) ? value : [value];
  return list
    .filter((item) => isPresent(item))
    .map((item) =>
      isText(item) || isNumber(item) ? String(item).trim() : invalid
    )
    .filter(Boolean);
};

const modeOf = (value: Value): Mode => {
  switch (value) {
    case "AUTO":
    case "a": {
      return "a";
    }
    case "MANUAL":
    case "m": {
      return "m";
    }
    default: {
      return "c";
    }
  }
};
/** Google Tag Manager describes how its variables found each value. */
const originOf = (source: Fields, name: string, index: number) => {
  const entry = fieldsOf(source._tag_metadata)[name];
  const {
    location: place,
    mode,
    selector,
    testReason: reason,
  } = fieldsOf(Array.isArray(entry) ? entry[index] : entry);
  return {
    ...(isText(place) && { location: place }),
    ...(isText(selector) && { selector }),
    ...(isNumber(reason) && { reason }),
    mode: modeOf(mode),
  };
};

const detailsOf = (
  source: Fields,
  rules: readonly Rule[],
  suffix = ""
): Detail[] =>
  rules.flatMap(({ digest, key, name, normalize }) => {
    const hashed = digest ? source[digest] : undefined;
    const field = digest && isPresent(hashed) ? digest : name;
    return listOfInput(source[field]).map((text, index) => ({
      hashed: isSha256(text),
      key: key + suffix,
      normalize,
      text,
      ...originOf(source, field, index),
    }));
  });

/** Read the identifiers that a page supplies through `user_data`. */
const suppliedDetails = (data: Fields): Detail[] => {
  const addresses = Array.isArray(data.address) ? data.address : [data.address];
  return [
    ...detailsOf(data, contactRules),
    ...detailsOf(data, nameRules),
    ...detailsOf(fieldsOf(data.home_address), placeRules),
    ...addresses.flatMap((address, index) =>
      isFields(address)
        ? detailsOf(address, [...nameRules, ...placeRules], `${index}`)
        : []
    ),
  ];
};

const foundDetails = (contacts: readonly FoundContact[]): Detail[] => {
  const address = contacts.some(({ kind }) => kind !== "em" && kind !== "pn");
  const rules = [...contactRules, ...nameRules, ...placeRules];
  return rules.flatMap(({ key, normalize }) =>
    contacts
      .filter(({ kind }) => kind === key)
      .map((contact) => ({
        hashed: false,
        key: address && key !== "em" && key !== "pn" ? `${key}0` : key,
        location: contact.tag,
        mode: "a" as const,
        normalize,
        ...(contact.reason && { reason: contact.reason }),
        selector: contact.selector,
        text: contact.text,
      }))
  );
};

const hash = async (text: string) => {
  const bytes = new TextEncoder().encode(text);
  return webSafe(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
};

const encodeDetail = async (detail: Detail) => {
  if (detail.hashed) {
    return { value: detail.text };
  }
  const normalized = detail.normalize(detail.text);
  if (normalized === invalid) {
    return { normalized, value: normalized };
  }
  return readable.test(detail.key)
    ? { normalized, value: encodeURIComponent(normalized) }
    : { normalized, value: await hash(normalized) };
};

const describe = (detail: Detail, position: number, normalized?: string) =>
  [
    `i${position}`,
    `f${detail.key}`,
    `m${detail.mode}`,
    detail.hashed && "p1",
    normalized && `r${detail.text.length}`,
    normalized && `n${normalized.length}`,
    detail.location && `l${detail.location}`,
    detail.selector && `s!b64!${encodeText(detail.selector.slice(0, 71))}`,
    detail.reason && `t${detail.reason}`,
  ]
    .filter(Boolean)
    .join(".");

/** Normalize and hash what is known. Places are sent in a readable form. */
export const encodeUser = async ({
  details,
  mode,
}: KnownUser): Promise<MatchedUser> => {
  if (location.protocol !== "https:" || !crypto.subtle) {
    return { em: "tv.1~ec.e3", emd: "tvd.1", mode };
  }
  const encoded = await Promise.all(details.map((item) => encodeDetail(item)));
  const identifiers: string[] = ["tv.1"];
  const descriptions: string[] = ["tvd.1"];
  for (const [index, detail] of details.entries()) {
    const result = encoded[index];
    if (result?.value) {
      identifiers.push(`${detail.key}.${result.value}`);
      descriptions.push(
        describe(detail, identifiers.length - 1, result.normalized)
      );
    }
  }
  return { em: identifiers.join("~"), emd: descriptions.join("~"), mode };
};

/** The identifiers that a page supplies. */
export const suppliedUser = (data: Fields): KnownUser => ({
  details: suppliedDetails(data),
  mode: modeOf(data._tag_mode),
});
/** Contact details that were found on the page. */
export const foundUser = (contacts: readonly FoundContact[]): KnownUser => ({
  details: foundDetails(contacts),
  mode: "a",
});
/** Lead hits leave out what was only guessed, and do not say why Google may doubt the rest. */
export const certainUser = ({ details, mode }: KnownUser): KnownUser => ({
  details: details
    .filter(({ reason }) => reason !== reasons.guessed)
    .map(({ reason: _reason, ...detail }) => detail),
  mode,
});
