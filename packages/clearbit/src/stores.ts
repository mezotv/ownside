import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { copyValue, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export interface CookieOptions {
  domain?: string | null | undefined;
  /** Lifetime in milliseconds. Defaults to a year. */
  maxage?: number;
  path?: string;
  secure?: boolean;
}
export interface Store {
  get: (key: string) => Value;
  remove: (key: string) => void;
  set: (key: string, value: Value) => void;
}
const year = 31_536_000_000;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    // Other scripts can leave text here that is not encoded.
  }
};
export const readRawCookie = (name: string) =>
  decode(cookieEntries().findLast(([key]) => decode(key) === name)?.[1] ?? "");
export const writeRawCookie = (
  name: string,
  value: string | null,
  { domain, maxage = year, path = "/", secure = false }: CookieOptions
) => {
  const expires = new Date(Date.now() + (value === null ? -1 : maxage));
  writeCookie(
    encodeURIComponent(name),
    encodeURIComponent(value ?? ""),
    [
      `path=${path}`,
      ...(domain ? [`domain=${domain}`] : []),
      `expires=${expires.toUTCString()}`,
      ...(secure ? ["secure"] : []),
    ].join("; ")
  );
};

/** The widest domain that accepts cookies, with a leading dot. */
export const cookieDomain = () => {
  for (const name of cookieDomains(location.hostname)) {
    const domain = `.${name}`;
    writeRawCookie("__tld__", "1", { domain });
    if (readRawCookie("__tld__")) {
      writeRawCookie("__tld__", null, { domain });
      return domain;
    }
  }
};

export const cookieStore = (options: CookieOptions = {}): Store => {
  const settings = {
    ...options,
    domain: options.domain === undefined ? cookieDomain() : options.domain,
  };
  const store: Store = {
    get: (key) => parseValue(readRawCookie(key) || null) ?? null,
    remove: (key) => writeRawCookie(key, null, settings),
    set: (key, value) =>
      writeRawCookie(key, JSON.stringify(value) ?? "undefined", settings),
  };
  store.set("cb:test", true);
  if (!store.get("cb:test")) {
    settings.domain = undefined;
  }
  store.remove("cb:test");
  return store;
};

const area = "localStorage";
export const pageStore = ({ enabled = true } = {}): Store => ({
  get(key) {
    const text = enabled ? readStorage(area, key) : null;
    const value = text === null ? undefined : parseValue(text);
    // Other scripts can leave text here that is not JSON.
    return value === undefined ? (text ?? undefined) : value;
  },
  remove(key) {
    if (enabled) {
      writeStorage(area, key, null);
    }
  },
  set(key, value) {
    if (enabled) {
      writeStorage(area, key, JSON.stringify(value) ?? null);
    }
  },
});

export const memoryStore = (): Store => {
  const items = new Map<string, Value>();
  return {
    get: (key) => copyValue(items.get(key)),
    remove: (key) => {
      items.delete(key);
    },
    set: (key, value) => {
      items.set(key, copyValue(value));
    },
  };
};

/** Delete entries of earlier visits wherever the client may have put them. */
export const forgetStored = (names: string[], options: StoreOptions = {}) => {
  for (const name of names) {
    writeStorage(area, name, null);
    if (readRawCookie(name)) {
      for (const domain of [options.cookie?.domain ?? cookieDomain(), null]) {
        writeRawCookie(name, null, { ...options.cookie, domain });
      }
    }
  }
};

export interface Stores {
  cookies: Store;
  /** Where identifiers go: cookies, or local storage without them. */
  ids: Store;
  traits: Store;
}
export interface StoreOptions {
  cookie?: CookieOptions;
  localStorage?: { enabled?: boolean };
}
interface Host extends Window {
  __clearbit_no_cookies?: boolean;
}
const accepts = (store: Store) => {
  store.set("pfjs:cookies", true);
  const isAccepted = Boolean(store.get("pfjs:cookies"));
  store.remove("pfjs:cookies");
  return isAccepted;
};
export const browserStores = (options: StoreOptions = {}): Stores => {
  const cookies = cookieStore(options.cookie);
  const traits = pageStore(options.localStorage);
  const host: Host = window;
  if (!host.__clearbit_no_cookies && accepts(cookies)) {
    return { cookies, ids: cookies, traits };
  }
  return { cookies, ids: accepts(traits) ? traits : memoryStore(), traits };
};
/** Before permission, identifiers stay here and are forgotten. */
export const temporaryStores = (): Stores => {
  const store = memoryStore();
  return { cookies: store, ids: store, traits: store };
};
