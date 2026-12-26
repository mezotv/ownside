import { cookieEntries, readCookie, writeCookie } from "@ownside/core/cookies";
import { sha1Hex } from "@ownside/core/digests";
import { readStorage, writeStorage } from "@ownside/core/storage";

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
  const saved = writeStorage("localStorage", visitorKey, value);
  return saved || readCookie(visitorCookie) === value ? value : undefined;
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
export const saveSyncState = (state: string, domain: string) => {
  writeStorage("localStorage", syncKey, state);
  writeCookie(
    syncKey,
    // LiveIntent leaves the characters that cookies allow as they are.
    encodeURIComponent(state).replaceAll(
      /%(?:2[346B]|5E|60|7C)/gu,
      decodeURIComponent
    ),
    `path=/; domain=${domain}; SameSite=Lax; expires=${days(730)}`
  );
};

export const partnerIdentifier = (name: string) =>
  readCookie(name) || readStorage("localStorage", name) || undefined;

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
};
