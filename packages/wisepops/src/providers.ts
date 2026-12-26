import { cookieEntries } from "@ownside/core/cookies";

import { secondsInDay } from "./site.js";

/** Where the state of a visitor is kept. */
export interface Provider {
  get: (name: string) => string | null;
  remove: (name: string) => void;
  /** Throws when the value does not fit. */
  set: (name: string, value: string, session?: boolean) => void;
}
export interface Retention {
  /** Drop everything with the browser session until the visitor agrees. */
  sessionOnly: boolean;
}

const isAddress = (labels: string[]) =>
  labels.length === 4 && Number(labels[3]) > 0;
/** The parent domains of a host, shortest first. */
export const parentDomains = (hostname: string) => {
  const labels = hostname.split(".");
  return labels.length < 2 || isAddress(labels)
    ? []
    : labels
        .slice(1)
        .map((_, index) => labels.slice(labels.length - 2 - index).join("."));
};
/** Read a cookie. Older versions wrote JSON with `escape`. */
export const cookieValue = (name: string) => {
  const raw = document.cookie
    .split(";")
    .map((pair) => pair.split("="))
    .find(([key]) => key?.trim() === name)?.[1];
  if (raw === undefined) {
    return null;
  }
  try {
    return decodeURIComponent(raw.trim());
  } catch {
    return raw;
  }
};
const writeCookie = (cookie: string) => {
  // oxlint-disable-next-line unicorn/no-document-cookie -- Campaigns read the state back synchronously.
  document.cookie = cookie;
};
const probe = "wisepops_tld";
/** Find the shortest domain that accepts cookies. Browsers refuse public suffixes. */
export const cookieDomain = (hostname = location.hostname) =>
  parentDomains(hostname).find((domain) => {
    const attributes = `domain=.${domain};path=/;samesite=lax`;
    writeCookie(`${probe}=1;${attributes}`);
    const accepted = cookieEntries().some(([name]) => name === probe);
    writeCookie(`${probe}=;${attributes};max-age=0`);
    return accepted;
  });

const removeCookie = (name: string) => {
  const key = encodeURIComponent(name);
  const { hostname, pathname } = location;
  const domains = new Set(["", ...parentDomains(hostname), hostname]);
  for (const domain of domains) {
    const scope = domain && `;domain=.${domain}`;
    for (const path of new Set(["/", pathname])) {
      writeCookie(`${key}=${scope};path=${path};samesite=lax;max-age=0`);
    }
  }
};
export const createCookies = (retention: Retention) => {
  let maxSize = 3072;
  let days = 730;
  return {
    get: cookieValue,
    remove: removeCookie,
    set(name: string, value: string, session = true) {
      const domain = cookieDomain();
      const cookie = [
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
        ...(domain ? [`domain=.${domain}`] : []),
        ...(session || retention.sessionOnly
          ? []
          : [`max-age=${days * secondsInDay}`]),
        "path=/",
        "samesite=lax",
      ].join(";");
      if (cookie.length > maxSize) {
        throw new Error(`Cookie is too big (${name})`);
      }
      removeCookie(name);
      writeCookie(cookie);
    },
    setDays(value: number) {
      days = value;
    },
    setMaxSize(value: number) {
      maxSize = value;
    },
  };
};

const works = (area: Storage) => {
  const key = "wisepops_test";
  area.setItem(key, key);
  const same = area.getItem(key) === key;
  area.removeItem(key);
  return same;
};
export const createBrowserStorage = (retention: Retention) => ({
  available() {
    try {
      return works(sessionStorage) && works(localStorage);
    } catch {
      return false;
    }
  },
  get(name: string) {
    try {
      return sessionStorage.getItem(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  remove(name: string) {
    sessionStorage.removeItem(name);
    localStorage.removeItem(name);
  },
  set(name: string, value: string, session = false) {
    const area =
      session || retention.sessionOnly ? sessionStorage : localStorage;
    area.setItem(name, value);
  },
});
