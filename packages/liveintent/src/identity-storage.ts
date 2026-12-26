import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { sha1Hex } from "@ownside/core/digests";
import { readStorage, writeStorage } from "@ownside/core/storage";

import type { ResolveAction } from "./types.js";

const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
const probe = "_li_dcdm_c";
const visitorCookie = "_lc2_fpi";
const sessionCookie = "_lc2_fpi_js";
const visitorKey = "_li_duid";
const syncKey = "_li_ss";
const decisionPrefix = "lidids.";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;
const days = (count: number) =>
  new Date(Date.now() + count * 86_400_000).toUTCString();

/** Find the widest domain on which this page can store a cookie. */
export const cookieDomain = () => {
  const labels = location.hostname.split(".");
  for (let count = 1; count <= labels.length; count += 1) {
    const domain = `.${labels.slice(-count).join(".")}`;
    writeCookie(probe, domain, `path=/; domain=${domain}; SameSite=Lax`);
    if (readCookie(probe) === domain) {
      return domain;
    }
  }
  writeCookie(probe, "", "path=/; max-age=0");
  return `.${location.hostname}`;
};

const timestamp = () => {
  let rest = Date.now();
  let encoded = "";
  for (let index = 0; index < 10; index += 1) {
    encoded = (alphabet[rest % 32] ?? "") + encoded;
    rest = Math.floor(rest / 32);
  }
  return encoded;
};
const createVisitor = (domain: string) => {
  const site = sha1Hex(domain.replace(/^\./u, "")).slice(0, 12);
  const random = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (byte) => alphabet[byte % 32]
  ).join("");
  return `${site}--${timestamp()}${random}`;
};

/** Reuse the visitor ID from any of its three locations, then refresh all of them. */
export const visitorId = (domain: string) => {
  const value =
    readCookie(visitorCookie) ??
    readCookie(sessionCookie) ??
    readStorage("localStorage", visitorKey) ??
    createVisitor(domain);
  if (readCookie(visitorCookie) !== value) {
    writeCookie(
      visitorCookie,
      encodeURIComponent(value),
      `path=/; domain=${domain}; expires=${days(730)}`
    );
  }
  writeCookie(
    sessionCookie,
    encodeURIComponent(value),
    `path=/; domain=${domain}`
  );
  writeStorage("localStorage", visitorKey, value);
  return value;
};

const valid = (values: string[]) =>
  values.map((value) => value.trim()).filter((value) => uuid.test(value));

/** Ad decision IDs from the landing URL, kept for 30 days. */
export const decisionIds = (query: URLSearchParams, domain: string) => {
  const landed = valid(query.getAll("li_did"));
  const saved = cookieEntries()
    .filter(([name]) => name.includes(decisionPrefix))
    .map(([, value]) => value);
  for (const id of new Set(landed)) {
    writeCookie(
      `${decisionPrefix}${id}`,
      id,
      `path=/; domain=${domain}; SameSite=Lax; expires=${days(30)}`
    );
  }
  return [...new Set([...landed, ...valid(saved)])];
};

/** The progress of LiveIntent's partner sync, which its page reads and returns. */
export const syncState = () =>
  readStorage("localStorage", syncKey) || readCookie(syncKey) || undefined;
/** LiveIntent leaves the characters that cookies allow as they are. */
const cookieText = (value: string) =>
  encodeURIComponent(value).replaceAll(
    /%(?:2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu,
    decodeURIComponent
  );
export interface CookieOptions {
  domain?: string | undefined;
  expires?: Date | undefined;
  sameSite?: string | undefined;
}
export const saveCookie = (
  name: string,
  value: string,
  { domain, expires, sameSite }: CookieOptions
) =>
  writeCookie(
    cookieText(name),
    cookieText(value),
    [
      "path=/",
      `expires=${expires?.toUTCString() ?? days(730)}`,
      ...(sameSite ? [`SameSite=${sameSite}`] : []),
      ...(domain ? [`domain=${domain}`] : []),
    ].join("; ")
  );
export const saveSyncState = (state: string, domain: string) => {
  writeStorage("localStorage", syncKey, state);
  saveCookie(syncKey, state, { domain, sameSite: "Lax" });
};

export const partnerIdentifier = (name: string) =>
  readCookie(name) || readStorage("localStorage", name) || undefined;

/** The domain of each cookie, and the storage entries, that `resolve` commands name. */
const targetCookies = new Map<string, Set<string>>();
const targetEntries = new Set<string>();
/** Remember where resolved identities go, so that a denial can delete them. */
export const rememberTargets = (actions: ResolveAction[]) => {
  for (const action of actions) {
    if (action.type === "write_to_cookie") {
      const name = cookieText(action.targetKey);
      const domains = targetCookies.get(name) ?? new Set();
      targetCookies.set(name, domains.add(action.domain ?? ""));
    } else if (action.type === "write_to_local_storage") {
      targetEntries.add(action.targetKey);
    }
  }
};
const forgetTargets = () => {
  for (const [name, domains] of targetCookies) {
    for (const domain of domains) {
      writeCookie(
        name,
        "",
        `path=/; max-age=0${domain && `; domain=${domain}`}`
      );
    }
  }
  for (const name of targetEntries) {
    writeStorage("localStorage", name, null);
  }
};

/** Remove every identifier that this module can create. */
export const forgetIdentity = (domains: string[]) => {
  const names = [
    visitorCookie,
    sessionCookie,
    syncKey,
    probe,
    ...cookieEntries()
      .map(([name]) => name)
      .filter((name) => name.includes(decisionPrefix)),
  ];
  for (const name of names) {
    writeCookie(name, "", "path=/; max-age=0");
    for (const domain of domains) {
      writeCookie(name, "", `path=/; domain=${domain}; max-age=0`);
    }
  }
  writeStorage("localStorage", visitorKey, null);
  writeStorage("localStorage", syncKey, null);
  forgetTargets();
};

/** Remove the identifiers of earlier visits, on every domain this page can reach. */
export const forgetVisitor = () =>
  forgetIdentity(
    cookieDomains(location.hostname, 1).map((domain) => `.${domain}`)
  );
