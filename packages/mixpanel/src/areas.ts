import { cookieDomains, readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { shortId } from "./encoding.js";

type Name = "localStorage" | "sessionStorage";
/** Whether a browser storage area accepts and returns values. */
export const isUsable = (area: Name) => {
  const key = `__mplss_${shortId(8)}`;
  const usable =
    writeStorage(area, key, "xyz") && readStorage(area, key) === "xyz";
  writeStorage(area, key, null);
  return usable;
};

export interface CookieScope {
  /** Lifetime in days. A cookie without one ends with the browser session. */
  days?: number | undefined;
  domain?: string | undefined;
  crossSite?: boolean | undefined;
  crossSubdomain?: boolean | undefined;
  secure?: boolean | undefined;
}
export interface Area {
  parse: (name: string) => Fields | undefined;
  read: (name: string) => string | null;
  remove: (name: string, scope?: CookieScope) => void;
  write: (name: string, value: string, scope: CookieScope) => void;
}

const shortEnding = /[a-z0-9][a-z0-9-]+\.[a-z.]{2,6}$/iu;
const longEnding = /[a-z0-9][a-z0-9-]*\.[a-z]+$/iu;
/** Guess the registrable domain without a public suffix list, as Mixpanel does. */
export const baseDomain = (host: string) => {
  const ending = host.split(".").at(-1) ?? "";
  const pattern =
    ending.length > 4 || ending === "com" || ending === "org"
      ? longEnding
      : shortEnding;
  return pattern.exec(host)?.[0] ?? "";
};
const domainOf = ({ crossSubdomain, domain }: CookieScope) => {
  if (domain) {
    return `; domain=${domain}`;
  }
  const base = crossSubdomain ? baseDomain(location.hostname) : "";
  return base ? `; domain=.${base}` : "";
};
const write: Area["write"] = (name, value, scope) => {
  const parts = [`path=/${domainOf(scope)}`];
  if (scope.days) {
    const expires = new Date(Date.now() + scope.days * 86_400_000);
    parts.unshift(`expires=${expires.toUTCString()}`);
  }
  if (scope.crossSite) {
    parts.push("SameSite=None");
  }
  if (scope.crossSite || scope.secure) {
    parts.push("secure");
  }
  writeCookie(name, encodeURIComponent(value), parts.join("; "));
};

export const cookieArea: Area = {
  parse: (name) => parseFields(readCookie(name)),
  read: (name) => readCookie(name) ?? null,
  remove: (name, scope = {}) => write(name, "", { ...scope, days: -1 }),
  write,
};
export const localArea: Area = {
  parse: (name) => parseFields(readStorage("localStorage", name)),
  read: (name) => readStorage("localStorage", name),
  remove: (name) => {
    writeStorage("localStorage", name, null);
  },
  write: (name, value) => {
    writeStorage("localStorage", name, value);
  },
};
/** Remove every scope in which a cookie may have been written. */
export const removeCookie = (name: string, domain?: string) => {
  cookieArea.remove(name);
  cookieArea.remove(name, { crossSubdomain: true });
  if (domain) {
    cookieArea.remove(name, { domain });
  }
};
/** Remove a cookie from every domain that this page can write to. */
export const forgetCookie = (name: string, domain?: string) => {
  removeCookie(name, domain);
  for (const parent of cookieDomains(location.hostname)) {
    cookieArea.remove(name, { domain: `.${parent}` });
  }
};
