import { cookieEntries, writeCookie } from "@ownside/core/cookies";

import { parsePairs } from "./text.js";

export const visitorCookie = "_mkto_trk";
export const optOutCookie = "mkto_opt_out";
const day = 864e5;

export interface Visitor {
  id: string;
  token: string;
}

export interface CookieScope {
  domain: string;
  secure: boolean;
}

const ipv4 = /^(?:(?:\d|[1-9]\d|1\d{2}|2[0-4]\d|25[0-5])(?:\.|$)){4}$/u;

const labelCount = (
  hostname: string,
  labels: string[],
  selectorV2: boolean
) => {
  const last = labels.at(-1) ?? "";
  if (selectorV2) {
    if (labels.length === 4 && ipv4.test(hostname)) {
      return 4;
    }
    return last.length === 2 && labels.at(-2) === "co" ? 3 : 2;
  }
  if (last.length > 2) {
    return 2;
  }
  return last.length === 2 ? 3 : undefined;
};

/** Pick the cookie domain. Two-letter country domains keep three labels by default. */
export const cookieDomain = (
  hostname: string,
  level: number | null | undefined,
  selectorV2: boolean
) => {
  const labels = hostname.split(".");
  const count = level ?? labelCount(hostname, labels, selectorV2);
  return count === undefined
    ? hostname
    : labels.slice(-Math.max(count, 2)).join(".");
};

export const readPair = (name: string): Partial<Visitor> => {
  const raw = cookieEntries().find(([key]) => key === name)?.[1];
  if (raw === undefined) {
    return {};
  }
  const legacy = parsePairs(raw);
  const pairs =
    legacy.has("id") && legacy.has("token") ? legacy : parsePairs(raw, ":");
  const found: Partial<Visitor> = {};
  const id = pairs.get("id");
  const token = pairs.get("token");
  if (id !== undefined) {
    found.id = id;
  }
  if (token !== undefined) {
    found.token = token;
  }
  return found;
};

export const storePair = (
  name: string,
  pair: Partial<Visitor>,
  days: number,
  { domain, secure }: CookieScope
) => {
  const fields = [
    ["id", pair.id],
    ["token", pair.token],
  ] as const;
  const value = fields
    .filter(([, text]) => text !== undefined)
    .map(([key, text]) => `${key}:${encodeURIComponent(text ?? "")}`)
    .join("&");
  const expires = new Date(days > 0 ? Date.now() + day * days : Date.now() - 1);
  const scope = domain.includes(".") ? `; domain=${domain}` : "";
  return writeCookie(
    name,
    value,
    `expires=${expires.toUTCString()}; path=/${scope}${secure ? "; secure" : ""}`
  );
};

export const visitorToken = (domain: string) => {
  const words = crypto.getRandomValues(new Uint32Array(4));
  const random = Array.from(words, (word) =>
    word.toString(16).padStart(8, "0")
  ).join("");
  return `_mch-${domain}-${random}`;
};
