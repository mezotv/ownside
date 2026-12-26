import { parseValue } from "@ownside/core/values";

import { isNumber, isPresent } from "./values.js";
import type { Fields, Value } from "./values.js";

export type StorageType =
  | "cookieStorage"
  | "localStorage"
  | "memoryStorage"
  | "sessionStorage";
export const storageTypes = [
  "localStorage",
  "memoryStorage",
  "cookieStorage",
  "sessionStorage",
  "none",
] as const;

export interface CookieSettings {
  domain?: string | undefined;
  expires?: string | undefined;
  /** Lifetime in milliseconds. */
  maxage?: number | undefined;
  path?: string | undefined;
  samesite?: string | undefined;
  secure?: boolean | undefined;
}
export interface Engine {
  get: (key: string) => Value;
  keys: () => string[];
  remove: (key: string) => void;
  /** Throws when the browser refuses the write. */
  set: (key: string, value: string) => void;
}

const decode = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text);
  } catch {
    // Another script can store text that does not decode.
  }
};
const readCookies = () => {
  const found = new Map<string, string | undefined>();
  for (const pair of document.cookie.split(/\s*;\s*/u)) {
    const [name = "", value] = pair.split("=");
    const key = decode(name);
    if (key) {
      found.set(key, value ? decode(value) : undefined);
    }
  }
  return found;
};

const writeCookie = (
  name: string,
  value: string | null,
  settings: CookieSettings,
  page: Pick<Document, "cookie"> = document
) => {
  const lifetime = value === null ? -1 : settings.maxage;
  const expires = lifetime
    ? new Date(Date.now() + lifetime)
    : settings.expires && new Date(settings.expires);
  const parts = [
    `${encodeURIComponent(name)}=${encodeURIComponent(value ?? "")}`,
    settings.path && `path=${settings.path}`,
    settings.domain && `domain=${settings.domain}`,
    expires && `expires=${expires.toUTCString()}`,
    settings.samesite && `samesite=${settings.samesite}`,
    settings.secure && "secure",
  ];
  page.cookie = parts.filter(Boolean).join("; ");
};

const isAddress = /^\d+(?:\.\d+){3}$/u;
/** Find the widest domain that accepts a cookie. */
export const topDomain = (hostname = location.hostname) => {
  const labels = hostname.split(".");
  if (isAddress.test(hostname)) {
    return "";
  }
  if (labels.length === 1) {
    return hostname.includes("localhost") ? "localhost" : "";
  }
  for (let index = labels.length - 2; index >= 0; index -= 1) {
    const domain = labels.slice(index).join(".");
    const settings = {
      domain: `${domain.includes("localhost") ? "" : "."}${domain}`,
    };
    writeCookie("__tld__", "1", settings);
    if (readCookies().get("__tld__")) {
      writeCookie("__tld__", null, settings);
      return domain;
    }
  }
  return "";
};

export const cookieEngine = (settings: CookieSettings): Engine => ({
  get: (key) => readCookies().get(key) ?? null,
  keys: () => [...readCookies().keys()],
  remove: (key) => writeCookie(key, null, settings),
  set: (key, value) => writeCookie(key, value, settings),
});

export const localEngine = (): Engine => ({
  get(key) {
    const raw = localStorage.getItem(key);
    const parsed = parseValue(raw);
    // Text that is not JSON counts as it is.
    return parsed === undefined ? raw : parsed;
  },
  keys: () => Object.keys(localStorage),
  remove: (key) => localStorage.removeItem(key),
  // The vendor encodes the text a second time.
  set: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
});
export const sessionEngine = (): Engine => ({
  get: (key) => sessionStorage.getItem(key),
  keys: () => Object.keys(sessionStorage),
  remove: (key) => sessionStorage.removeItem(key),
  set: (key, value) => sessionStorage.setItem(key, value),
});
export const memoryEngine = (): Engine => {
  const values = new Map<string, string>();
  return {
    get: (key) => values.get(key) ?? null,
    keys: () => [...values.keys()],
    remove: (key) => values.delete(key),
    set: (key, value) => values.set(key, value),
  };
};

/** Storage that no longer changes once the visitor refused or the client stopped. */
export const whileActive = (engine: Engine, signal: AbortSignal): Engine => ({
  get: (key) => engine.get(key),
  keys: () => engine.keys(),
  remove(key) {
    if (!signal.aborted) {
      engine.remove(key);
    }
  },
  set(key, value) {
    if (!signal.aborted) {
      engine.set(key, value);
    }
  },
});

export const isUsable = (engine: Engine, probe: string) => {
  try {
    engine.set(probe, "true");
    const works = isPresent(engine.get(probe));
    if (works) {
      engine.remove(probe);
    }
    return works;
  } catch {
    return false;
  }
};
const quotaCodes = new Set([22, 1014]);
export const isFull = <Reason>(reason: Reason) =>
  reason instanceof DOMException &&
  (reason.name === "QuotaExceededError" || quotaCodes.has(reason.code));

/** Cookie options of the vendor, from the load options. */
export const parseCookieSettings = (options: Fields): CookieSettings => {
  const { domain, expires, maxage, path, samesite, secure } = options;
  return {
    ...(isPresent(domain) && { domain: String(domain) }),
    ...(isPresent(expires) && { expires: String(expires) }),
    ...(isNumber(maxage) && { maxage }),
    ...(isPresent(path) && { path: String(path) }),
    ...(isPresent(samesite) && { samesite: String(samesite) }),
    ...(isPresent(secure) && { secure: secure === true }),
  };
};
