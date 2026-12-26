import { readCookie, writeCookie } from "@ownside/core/cookies";

import { isNumber, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

export type StoreName = "cookie" | "localStorage" | "memory";
export interface CookieOptions {
  domain?: string;
  /** Lifetime in days. */
  maxage?: number;
  path?: string;
  sameSite?: string;
  secure?: boolean;
}
export interface Store {
  get: (key: string) => Value;
  readonly name: StoreName;
  remove: (key: string) => void;
  set: (key: string, value: Value) => void;
}

const address = /^\d+(?:\.\d+){3}$/u;
const encodedInValue = /[^\w!#$&'()*+\-./:<=>?@[\]^`{|}~]/gu;
const encodedInName = /[^\w!#$&'*+\-.^`|~]/gu;
const encode = (text: string, pattern: RegExp) =>
  text.replaceAll(pattern, (part) => encodeURIComponent(part));

const probed = new Map<string, string | undefined>();
/** Find the widest domain that accepts a cookie. Probe each hostname once. */
export const cookieDomain = (hostname = location.hostname) => {
  if (probed.has(hostname)) {
    return probed.get(hostname);
  }
  const labels = hostname.split(".");
  let found: string | undefined;
  const start = address.test(hostname) ? -1 : labels.length - 2;
  for (let index = start; index >= 0 && !found; index -= 1) {
    const domain = labels.slice(index).join(".");
    const attributes = `path=/; domain=.${domain}`;
    writeCookie("__tld__", "1", attributes);
    if (readCookie("__tld__")) {
      writeCookie(
        "__tld__",
        "",
        `${attributes}; expires=${new Date(0).toUTCString()}`
      );
      found = domain;
    }
  }
  probed.set(hostname, found);
  return found;
};

/**
 * Read stored JSON and keep any other text unchanged. A number counts only when
 * it prints back exactly, so a long numeric identifier keeps every digit.
 */
export const parseStored = (raw: string): Value => {
  try {
    const parsed: Value = JSON.parse(raw);
    return isNumber(parsed) && String(parsed) !== raw ? raw : parsed;
  } catch {
    return raw;
  }
};

/** The name under which a browser keeps a key. */
export const cookieName = (key: string) => encode(key, encodedInName);

export const cookieStore = (options: CookieOptions = {}): Store => {
  const domain = options.domain ?? cookieDomain();
  const attributes = (expires: Date) =>
    [
      `path=${options.path ?? "/"}`,
      `expires=${expires.toUTCString()}`,
      domain && `domain=${domain}`,
      options.secure && "secure",
      `samesite=${options.sameSite ?? "Lax"}`,
    ]
      .filter(Boolean)
      .join("; ");
  const remove = (key: string) => {
    writeCookie(cookieName(key), "", attributes(new Date(0)));
  };
  return {
    get(key) {
      const raw = readCookie(cookieName(key)) ?? readCookie(key);
      return raw === undefined ? null : parseStored(raw);
    },
    name: "cookie",
    remove,
    set(key, value) {
      if (value === null || value === undefined) {
        remove(key);
        return;
      }
      const lifetime = (options.maxage ?? 365) * 86_400_000;
      writeCookie(
        cookieName(key),
        encode(isText(value) ? value : JSON.stringify(value), encodedInValue),
        attributes(new Date(Date.now() + lifetime))
      );
    },
  };
};

export const localStore = (): Store => ({
  get(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? null : parseStored(raw);
    } catch {
      console.warn(`Unable to access ${key}, localStorage may be unavailable`);
      return null;
    }
  },
  name: "localStorage",
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      console.warn(`Unable to access ${key}, localStorage may be unavailable`);
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      console.warn(`Unable to access ${key}, localStorage may be full`);
    }
  },
});

export const memoryStore = (): Store => {
  const values: Fields = {};
  return {
    get: (key) => values[key] ?? null,
    name: "memory",
    remove(key) {
      values[key] = undefined;
    },
    set(key, value) {
      values[key] = value;
    },
  };
};

export const createStores = (
  names: readonly StoreName[],
  cookie?: CookieOptions
) =>
  names.map((name) => {
    if (name === "cookie") {
      return cookieStore(cookie);
    }
    return name === "localStorage" ? localStore() : memoryStore();
  });

const settled = (value: Value) => (isNumber(value) ? String(value) : value);

/**
 * Several stores that hold the same values. Reads prefer the earlier store. Once
 * the signal aborts, values stay in memory, so a client that the page kept still
 * works but leaves nothing in the browser.
 */
export class LayeredStorage {
  readonly #afterwards: readonly Store[];
  readonly #present: readonly Store[];
  readonly #signal: AbortSignal | undefined;

  constructor(stores: readonly Store[], signal?: AbortSignal) {
    this.#present = stores;
    this.#afterwards = stores.length ? [memoryStore()] : [];
    this.#signal = signal;
  }

  get #stores() {
    return this.#signal?.aborted ? this.#afterwards : this.#present;
  }

  get(key: string): Value {
    for (const store of this.#stores) {
      const value = store.get(key);
      if (value !== null && value !== undefined) {
        return value;
      }
    }
    return null;
  }

  set(key: string, value: Value) {
    for (const store of this.#stores) {
      store.set(key, value);
    }
  }

  clear(key: string) {
    for (const store of this.#stores) {
      store.remove(key);
    }
  }

  /** Read a value and write it back to every store that lost it. */
  getAndSync(key: string): Value {
    const value = settled(this.get(key));
    this.set(key, value);
    return value;
  }

  /** Like getAndSync, but the cookie wins because subdomains share it. */
  getConsistent(key: string): Value {
    const present = this.#stores
      .map((store) => ({ name: store.name, value: store.get(key) }))
      .filter(
        ({ value }) => value !== null && value !== undefined && value !== ""
      );
    const winner =
      present.find(({ name }) => name === "cookie") ?? present.at(0);
    const value = settled(winner?.value ?? null);
    this.set(key, value);
    return value;
  }
}
