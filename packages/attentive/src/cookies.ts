import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { writeStorage } from "@ownside/core/storage";
import { parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { CreativeMessage } from "./creative-message.js";

const day = 86_400_000;
// The characters that the creative tag leaves readable in a cookie value.
const readable = /%(?:2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu;
const encode = (value: string) =>
  encodeURIComponent(value).replaceAll(readable, decodeURIComponent);

export const inDays = (days: number) => new Date(Date.now() + days * day);
export const inSeconds = (seconds: number) =>
  new Date(Date.now() + seconds * 1000);
export const halfHour = () => inSeconds(1800);

/** Cookies of the creative tag. They follow the root domain when the account has one. */
export const createCookies = (root?: string) => {
  const attributes = (expires?: Date) => {
    const shared = root && location.host.includes(root.replace(/^\./u, ""));
    return [
      "path=/",
      ...(location.protocol === "https:" ? ["secure"] : []),
      ...(expires ? [`expires=${expires.toUTCString()}`] : []),
      ...(shared ? [`domain=${root}`] : []),
    ].join("; ");
  };
  return {
    remove(name: string) {
      writeCookie(name, "", `path=/; expires=${new Date(0).toUTCString()}`);
    },
    set(name: string, value: string, expires?: Date) {
      writeCookie(name, encode(value), attributes(expires));
    },
  };
};
export type Cookies = ReturnType<typeof createCookies>;

/** Values that the product tracker keeps between pages, as JSON. */
export const createStore = (prefix: string) => ({
  read(name: string): Value {
    return parseValue(readCookie(`${prefix}${name}`));
  },
  remove(name: string) {
    writeCookie(
      `${prefix}${name}`,
      "",
      "expires=Thu, 01 Jan 1970 00:00:01 GMT; path=/"
    );
  },
  /** Without a date, the value lasts until the browser closes. */
  write(name: string, value: string, expires?: Date) {
    writeCookie(
      `${prefix}${name}`,
      JSON.stringify(value),
      expires ? `path=/; expires=${expires.toUTCString()}` : "path=/"
    );
  },
});
export type Store = ReturnType<typeof createStore>;

/** Set a cookie for a creative. It can only touch Attentive's own names. */
export const writeRequested = ({
  cookieAttributes = [],
  cookieName,
  cookieValue = "",
}: CreativeMessage) => {
  if (cookieName) {
    const name = cookieName.startsWith("__attentive")
      ? cookieName
      : `__attentive${cookieName}`;
    writeCookie(name, cookieValue, ["path=/", ...cookieAttributes].join("; "));
  }
};

const ownName = /^(?:__attentive|__?attn_|attntv_)/u;
/** Delete the visitor ID, contact details and everything else that Attentive stored. */
export const forgetStored = () => {
  const names = cookieEntries()
    .map(([name]) => name)
    .filter((name) => ownName.test(name));
  for (const name of names) {
    const attributes = `path=/; expires=${new Date(0).toUTCString()}`;
    writeCookie(name, "", attributes);
    for (const domain of cookieDomains(location.hostname)) {
      writeCookie(name, "", `${attributes}; domain=${domain}`);
    }
  }
  for (const name of ["__attentive_id", "_attn_"]) {
    writeStorage("localStorage", name, null);
  }
};

/** Every Attentive cookie, as the creative expects them. */
export const attentiveCookies = () => {
  const found: Record<string, string> = {};
  for (const pair of document.cookie.split("; ")) {
    if (pair.startsWith("__attentive")) {
      const [name = "", ...rest] = pair.split("=");
      found[name] = rest.join("");
    }
  }
  return found;
};
