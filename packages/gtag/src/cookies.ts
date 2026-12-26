import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

export interface CookieSettings {
  /** "auto" finds the widest domain the browser accepts; "none" keeps the host only. */
  domain: string;
  /** Seconds. Zero makes a session cookie. */
  expires: number;
  flags: string;
  path: string;
  prefix: string;
}

const address = /^[\d.]+$|:/u;

const candidates = (domain: string) => {
  if (domain === "none") {
    return [undefined];
  }
  if (domain !== "auto") {
    return [domain, undefined];
  }
  const { hostname } = location;
  return address.test(hostname) || !hostname.includes(".")
    ? [undefined]
    : [...cookieDomains(hostname), undefined];
};

const attributesOf = (
  { expires, flags, path }: CookieSettings,
  now: number,
  domain?: string
) =>
  [
    `path=${path || "/"}`,
    expires > 0 && `expires=${new Date(now + expires * 1000).toUTCString()}`,
    domain && `domain=${domain}`,
    flags,
  ]
    .filter(Boolean)
    .join("; ");

export const cookieValues = (name: string) =>
  cookieEntries().flatMap(([key, value]) => {
    if (key !== name) {
      return [];
    }
    try {
      return [decodeURIComponent(value)];
    } catch {
      return [];
    }
  });

const encodeValue = (value: string) =>
  encodeURIComponent(value).replaceAll("%24", "$");

/** Write a cookie on the widest accepted domain. Returns false when all are refused. */
export const saveCookie = (
  name: string,
  value: string,
  settings: CookieSettings,
  now = Date.now()
) => {
  for (const domain of candidates(settings.domain)) {
    writeCookie(name, encodeValue(value), attributesOf(settings, now, domain));
    if (cookieValues(name).includes(value)) {
      return true;
    }
  }
  return false;
};

const domainLabels = (domain: string) =>
  domain.replace(/^\./u, "").split(".").length;
const pathParts = (path: string) =>
  path === "/" ? 1 : path.replace(/\/$/u, "").split("/").length;

/**
 * Google cookies start with the number of labels and path segments they apply to.
 * It counts the setting as written, so that "auto" and "none" are one label.
 */
export const cookieDepth = ({ domain, path }: CookieSettings) => {
  const width = domainLabels(domain);
  const depth = pathParts(path);
  return depth > 1 ? `${width}-${depth}` : `${width}`;
};

interface Scoped {
  depth: string;
}
export type CookieScope = Pick<CookieSettings, "domain" | "path">;
export const defaultScope: CookieScope = { domain: "auto", path: "/" };
const nearest = <Found extends Scoped>(
  found: readonly Found[],
  part: 0 | 1,
  wanted: number
) => {
  const sizeOf = ({ depth }: Found) => Number(depth.split("-")[part]) || 1;
  const smallest = Math.min(...found.map((cookie) => sizeOf(cookie)));
  const size = found.some((cookie) => sizeOf(cookie) === wanted)
    ? wanted
    : smallest;
  return found.filter((cookie) => sizeOf(cookie) === size);
};

/** Choose between cookies of one name: first the domain that was asked for, then the path. */
export const closest = <Found extends Scoped>(
  found: readonly Found[],
  { domain, path }: CookieScope
): Found | undefined =>
  nearest(nearest(found, 0, domainLabels(domain)), 1, pathParts(path))[0];
