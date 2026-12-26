import { cookieEntries, writeCookie } from "@ownside/core/cookies";

import { isAmount, isList, isThing } from "./items.js";
import type { Item } from "./items.js";

export interface CookieAttributes {
  domain?: string;
  /** Days from now, or a date. */
  expires?: Date | number;
  path?: string;
  sameSite?: string;
  secure?: boolean;
}
export interface SatelliteCookie {
  /** Without a name this gives every cookie. */
  get: (() => Record<string, string>) & ((name: string) => string | undefined);
  remove: (name: string, attributes?: CookieAttributes) => void;
  set: (name: string, value: Item, attributes?: CookieAttributes) => void;
}

const day = 864e5;
const plainInName = /%(?:2[346B]|5E|60|7C)/gu;
const plainInValue = /%(?:2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu;
const encoded = /(?:%[\dA-F]{2})+/giu;

const decode = (text: string) => {
  const bare = text.startsWith('"') ? text.slice(1, -1) : text;
  return bare.replaceAll(encoded, decodeURIComponent);
};
const all = () => {
  const jar = new Map<string, string>();
  for (const [key, value] of cookieEntries()) {
    try {
      const name = decodeURIComponent(key);
      jar.set(name, jar.get(name) ?? decode(value));
    } catch {
      // Another script wrote text that is not encoded in UTF-8.
    }
  }
  return jar;
};
export const readSatelliteCookie = (name: string) => all().get(name);
// SAFETY: The number of arguments decides which of the two results is due.
const read = ((...names: string[]) =>
  names.length
    ? readSatelliteCookie(names[0] ?? "")
    : Object.fromEntries(all())) as SatelliteCookie["get"];
const write = (
  name: string,
  value: Item,
  { domain, expires, path = "/", sameSite, secure }: CookieAttributes = {}
) => {
  const text = isThing(value) || isList(value) ? JSON.stringify(value) : value;
  const end = isAmount(expires)
    ? new Date(Date.now() + expires * day)
    : expires;
  writeCookie(
    encodeURIComponent(name)
      .replaceAll(plainInName, decodeURIComponent)
      .replaceAll("(", "%28")
      .replaceAll(")", "%29"),
    encodeURIComponent(String(text)).replaceAll(
      plainInValue,
      decodeURIComponent
    ),
    [
      `path=${path}`,
      end && `expires=${end.toUTCString()}`,
      domain && `domain=${domain}`,
      sameSite && `sameSite=${sameSite}`,
      secure && "secure",
    ]
      .filter(Boolean)
      .join("; ")
  );
};

/** Read and write cookies as `_satellite.cookie` does. */
export const satelliteCookie: SatelliteCookie = {
  get: read,
  remove: (name, attributes) => write(name, "", { ...attributes, expires: -1 }),
  set: write,
};
