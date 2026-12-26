import { readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, isFields, isNumber, parseValue } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import { day } from "./numbers.js";

export const defaultLifetime = 100 * day;
interface Place {
  /** Never use a cookie, whatever the page asks. */
  localOnly?: boolean;
  /** Use the name as it is, without the prefix and the key of the account. */
  plain?: boolean;
  suffix?: string | undefined;
}
interface Writing extends Place {
  lifetime?: number | undefined;
}
interface StoreOptions {
  apiKey: string;
  config: Config;
  consent: ConsentTiers;
  /** Nothing is stored any more once this aborts. */
  signal: AbortSignal;
}

/** Where the tab keeps its last addresses, under the name that Pendo uses. */
export const historyName = "previous_page_loads";
/** Remove the entries whose names belong to Pendo. */
export const removeStored = (
  area: "localStorage" | "sessionStorage",
  isOurs: (name: string) => boolean
) => {
  try {
    const storage = globalThis[area];
    for (const name of Object.keys(storage)) {
      if (isOurs(name)) {
        storage.removeItem(name);
      }
    }
  } catch {
    // The browser can deny access to storage.
  }
};
/** The page can limit the names that Pendo may store. */
const allows = (config: Config, name: string) => {
  const keys = config.value("storage.allowKeys");
  return Array.isArray(keys) ? keys.includes(name) : keys === "*" || !keys;
};
const unwrap = (raw: string | null | undefined) => {
  if (raw === null || raw === undefined) {
    return;
  }
  const parsed = parseValue(raw);
  if (!isFields(parsed) || !("ttl" in parsed) || !("value" in parsed)) {
    return raw;
  }
  const { ttl, value } = parsed;
  return isNumber(ttl) && ttl > 0 && ttl < Date.now()
    ? undefined
    : String(value || parsed);
};
/** The domain for cookies, when it covers the page or cannot be checked. */
const domainOf = (domain: string | undefined) => {
  const bare = domain?.replace(/^\./u, "");
  return bare && `.${location.hostname}`.endsWith(`.${bare}`)
    ? `.${bare}`
    : undefined;
};

/**
 * Keep small texts in localStorage, in cookies when the page names a cookie domain, or
 * in memory when it forbids both.
 */
export const createStore = ({
  apiKey,
  config,
  consent,
  signal,
}: StoreOptions) => {
  const memory = new Map<string, string>();
  const domain = domainOf(config.text("cookieDomain"));
  const nameOf = (name: string, { plain, suffix }: Place = {}) =>
    plain ? name : `_pendo_${name}.${suffix ?? apiKey}`;
  const hidden = () =>
    config.flag("disableCookies") || !consent.allowsIdentity();
  const usesArea = ({ localOnly }: Place) =>
    localOnly || !domain || config.flag("localStorageOnly");
  const capped = (lifetime: number) =>
    Math.min(lifetime, config.number("maxCookieTTLDays", Infinity) * day);
  const wrap = (value: string | number, lifetime: number | undefined) =>
    lifetime === undefined
      ? String(value)
      : JSON.stringify({ ttl: Date.now() + capped(lifetime), value });
  const writeCookieText = (key: string, text: string, lifetime: number) => {
    if (config.flag("preventCookieRefresh") && readCookie(key) === text) {
      return;
    }
    const secure = location.protocol === "https:";
    const expires = new Date(Date.now() + capped(lifetime)).toUTCString();
    writeCookie(
      key,
      encodeURIComponent(text),
      `expires=${expires};path=/${secure ? ";secure" : ""};SameSite=${secure ? "None" : "Strict"};domain=${domain}`
    );
  };
  const removeCookie = (key: string) => {
    const past = "path=/;expires=Thu, 01 Jan 1970 00:00:00 GMT";
    writeCookie(key, "", past);
    if (domain) {
      writeCookie(key, "", `${past};domain=${domain}`);
    }
  };
  const written = new Map<string, Place>();
  const clear = (name: string, place: Place = {}) => {
    const key = nameOf(name, place);
    memory.delete(key);
    if (usesArea(place)) {
      writeStorage("localStorage", key, null);
    } else {
      removeCookie(key);
    }
  };
  return {
    clear,
    /** Remove everything that this page stored for the visitor. */
    clearAll() {
      for (const [name, place] of written) {
        clear(name, place);
      }
    },
    read(name: string, place: Place = {}) {
      written.set(name, place);
      const key = nameOf(name, place);
      if (hidden()) {
        return unwrap(memory.get(key));
      }
      return usesArea(place)
        ? (unwrap(readStorage("localStorage", key)) ?? unwrap(memory.get(key)))
        : (readCookie(key) ?? unwrap(memory.get(key)));
    },
    write(
      name: string,
      text: string | number,
      { lifetime, ...place }: Writing = {}
    ) {
      if (signal.aborted || !allows(config, name)) {
        return;
      }
      written.set(name, place);
      const key = nameOf(name, place);
      if (hidden()) {
        memory.set(key, wrap(text, lifetime));
      } else if (!usesArea(place)) {
        writeCookieText(key, String(text), lifetime ?? defaultLifetime);
      } else if (!writeStorage("localStorage", key, wrap(text, lifetime))) {
        memory.set(key, wrap(text, lifetime));
      }
    },
  };
};
export type Store = ReturnType<typeof createStore>;

/** A tab that turns out to be a copy keeps the addresses it came from. */
export const clearTab = () =>
  removeStored("sessionStorage", (name) => /^_?pendo_/u.test(name));
/** Values that live as long as the tab, under the names that Pendo uses. */
export const createTabStore = (config: Config, signal: AbortSignal) => ({
  clear: clearTab,
  read: (name: string) => readStorage("sessionStorage", name),
  remove: (name: string) => writeStorage("sessionStorage", name, null),
  write(name: string, text: string) {
    if (!signal.aborted && allows(config, name)) {
      writeStorage("sessionStorage", name, text);
    }
  },
});
export type TabStore = ReturnType<typeof createTabStore>;

export const readRecord = (text: string | undefined) =>
  fieldsOf(parseValue(text));
