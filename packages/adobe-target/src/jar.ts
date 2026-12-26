import { cookieEntries } from "@ownside/core/cookies";

import type { Logger } from "./logger.js";

export interface CookieOptions {
  domain?: string;
  /** Days from now, or an exact moment. */
  expires?: number | Date;
  sameSite?: string;
  secure?: boolean;
}

const encoded = /(?:%[\dA-F]{2})+/giu;
const readable = /%(?:2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu;
const decode = (value: string) => {
  const inner = value.startsWith('"') ? value.slice(1, -1) : value;
  return inner.replaceAll(encoded, decodeURIComponent);
};
/** Keep the characters that a cookie value may contain readable. */
export const encodeValue = (value: string) =>
  encodeURIComponent(value).replaceAll(readable, decodeURIComponent);

const day = 86_400_000;
const attributesOf = ({ domain, expires, sameSite, secure }: CookieOptions) => {
  const moment =
    expires instanceof Date || expires === undefined
      ? expires
      : new Date(Date.now() + expires * day);
  return [
    "path=/",
    domain && `domain=${domain}`,
    moment && `expires=${moment.toUTCString()}`,
    sameSite && `sameSite=${sameSite}`,
    secure && "secure",
  ]
    .filter(Boolean)
    .join("; ");
};

export const allCookies = () => {
  const found = new Map<string, string>();
  for (const [name, value] of cookieEntries()) {
    try {
      found.set(decodeURIComponent(name), decode(value));
    } catch {
      // Another tool can store text that is not valid here.
    }
  }
  return found;
};
export const getCookie = (name: string) => {
  for (const [key, value] of cookieEntries()) {
    try {
      if (decodeURIComponent(key) === name) {
        return decode(value);
      }
    } catch {
      // Another tool can store text that is not valid here.
    }
  }
};
/** Store a value that is already encoded. */
export const putCookie = (
  name: string,
  value: string,
  options: CookieOptions = {}
) => {
  // oxlint-disable-next-line unicorn/no-document-cookie -- Finding the widest domain needs a synchronous write.
  document.cookie = `${encodeURIComponent(name)}=${value}; ${attributesOf(options)}`;
};
export const setCookie = (
  name: string,
  value: string,
  options: CookieOptions = {}
) => putCookie(name, encodeValue(value), options);
/** Store a value and tell the log, unless consent has ended. */
export const logCookie = (
  { logger, signal }: { logger: Logger; signal: AbortSignal },
  name: string,
  value: string,
  options: CookieOptions
) => {
  logger.info("Setting cookie", { name, value, ...options });
  // A monitor can end consent while it reads the log.
  if (!signal.aborted) {
    setCookie(name, value, options);
  }
};
export const removeCookie = (name: string, domain?: string) =>
  putCookie(name, "", { ...(domain && { domain }), expires: -1 });

const probe = "com.adobe.alloy.getTld";
/** Find the widest domain that accepts cookies by trying each one. */
export const findApexDomain = () => {
  const labels = location.hostname.toLowerCase().split(".");
  let domain = "";
  for (let size = 2; size <= labels.length; size += 1) {
    if (getCookie(probe)) {
      break;
    }
    domain = labels.slice(-size).join(".");
    setCookie(probe, probe, { domain });
  }
  removeCookie(probe, domain);
  return domain;
};

export const orgKey = (orgId: string) => orgId.replace("@", "_");
export const orgCookie = (orgId: string, key: string) =>
  `kndctr_${orgKey(orgId)}_${key}`;
