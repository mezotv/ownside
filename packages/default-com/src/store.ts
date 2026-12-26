import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

const year = 31_536_000;
const prefix = "_dflt_";
let site: { domain: string | undefined; hostname: string } | undefined;

/** The widest domain that accepts a cookie, found by writing one. */
const siteDomain = () => {
  const { hostname } = location;
  if (site?.hostname !== hostname) {
    const probe = `__dflt_cookie_scope_${Math.random().toString(36).slice(2)}`;
    const isAddress = /^[\d.]+$/u.test(hostname) || hostname.includes(":");
    const domain = isAddress
      ? undefined
      : cookieDomains(hostname).find((candidate) => {
          const scope = `Domain=.${candidate}; Path=/; SameSite=Lax`;
          writeCookie(probe, "1", scope);
          const isAccepted = readCookie(probe) === "1";
          writeCookie(probe, "", `${scope}; Max-Age=0`);
          return isAccepted;
        });
    site = { domain, hostname };
  }
  return site.domain;
};
const scope = (seconds: number) => {
  const domain = siteDomain();
  return `Max-Age=${seconds}; Path=/${domain ? `; Domain=.${domain}` : ""}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
};

export const readSaved = (name: string) => readCookie(prefix + name) ?? null;
export const readTab = (name: string) =>
  readStorage("sessionStorage", prefix + name);
export const writeSaved = (name: string, value: string) =>
  writeCookie(prefix + name, encodeURIComponent(value), scope(year));
export const writeTab = (name: string, value: string | null) =>
  writeStorage("sessionStorage", prefix + name, value);
/** Keep a value in a cookie for the site and a copy for this tab. */
export const save = (name: string, value: string) => {
  writeSaved(name, value);
  writeTab(name, value);
};
export const forget = (name: string) => {
  if (cookieEntries().some(([key]) => key === prefix + name)) {
    writeCookie(prefix + name, "", scope(0));
  }
  writeTab(name, null);
};

const lastingKeys = (start: string) => {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(start));
  } catch {
    return [];
  }
};
export const readLasting = (key: string) => readStorage("localStorage", key);
export const writeLasting = (key: string, value: string | null) =>
  writeStorage("localStorage", key, value);
/** Remove entries whose time stamp is older than the limit, or all of them. */
export const pruneLasting = (start: string, limit = 0) => {
  for (const key of lastingKeys(start)) {
    const written = Number(readLasting(key));
    if (!(Date.now() - written < limit)) {
      writeLasting(key, null);
    }
  }
};
