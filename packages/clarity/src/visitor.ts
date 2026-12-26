import { cookieDomains, cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

import type { ClaritySettings } from "./settings.js";

const day = 86_400_000;
const visitorCookie = "_clck";
const sessionCookie = "_clsk";
const sessionTimeout = 1_800_000;
const ownHostSuffix = "~1";

export const shortId = () =>
  (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0).toString(36);

const decode = (value: string) => {
  let text = value;
  // Other tools can encode the same cookie more than once.
  for (;;) {
    try {
      const decoded = decodeURIComponent(text);
      if (decoded === text) {
        return text;
      }
      text = decoded;
    } catch {
      return text;
    }
  }
};

export const readValue = (name: string, ownHostOnly = false) => {
  const raw = cookieEntries().find(([key]) => key === name)?.[1];
  if (raw === undefined) {
    return;
  }
  const value = decode(raw.split("=", 1)[0] ?? "");
  if (!ownHostOnly) {
    return value;
  }
  return value.endsWith(ownHostSuffix)
    ? value.slice(0, -ownHostSuffix.length)
    : undefined;
};

/** Write cookies on the widest domain the browser accepts. */
export const createJar = () => {
  let domain: string | undefined;
  return (name: string, value: string, days: number) => {
    const expires = new Date(Date.now() + days * day).toUTCString();
    const cookie = `${name}=${encodeURIComponent(value)};expires=${expires};path=/`;
    const write = (host: string) => {
      try {
        // oxlint-disable-next-line unicorn/no-document-cookie -- Domain discovery reads each attempt back synchronously.
        document.cookie = host ? `${cookie};domain=.${host}` : cookie;
      } catch {
        // Sandboxed documents cannot store cookies.
      }
    };
    if (domain === undefined && days === 0) {
      // Nothing was written yet, so an earlier visit may have used any domain.
      for (const candidate of ["", ...cookieDomains(location.hostname)]) {
        write(candidate);
      }
      return;
    }
    if (domain === undefined) {
      for (const candidate of cookieDomains(location.hostname)) {
        write(candidate);
        if (readValue(name) === value) {
          domain = candidate;
          return;
        }
      }
      domain = "";
    }
    write(domain);
  };
};
export type Jar = ReturnType<typeof createJar>;

const fields = (value: string) => value.split(value.includes("^") ? "^" : "|");
const integer = (text: string | undefined, radix = 10) =>
  Number.parseInt(text ?? "", radix);

export interface Visitor {
  birth: number;
  consented: boolean;
  expiry: number | null;
  id: string;
  version: number;
}

/** Read the visitor cookie. A stored permission turns tracking back on. */
export const readVisitor = (settings: ClaritySettings): Visitor => {
  const value = readValue(visitorCookie, !settings.includeSubdomains);
  const visitor: Visitor = {
    birth: 0,
    consented: false,
    expiry: null,
    id: shortId(),
    version: 0,
  };
  if (!value) {
    return visitor;
  }
  const [id = "", version, expiry, consent, birth] = fields(value);
  visitor.version = version === undefined ? 0 : integer(version);
  visitor.expiry = expiry === undefined ? null : integer(expiry, 36);
  visitor.consented = integer(consent) === 1;
  visitor.birth =
    birth !== undefined && visitor.version > 1 ? integer(birth) : 0;
  settings.track ||= visitor.consented;
  if (settings.track) {
    visitor.id = id;
  }
  return visitor;
};

export interface Visit {
  id: string;
  page: number;
  /** Whether an earlier page of the session chose a full recording. */
  full?: boolean;
  upload?: string;
}

/** Continue a session that was active in the last 30 minutes. */
export const readVisit = (settings: ClaritySettings): Visit => {
  const value = readValue(sessionCookie, !settings.includeSubdomains);
  const [id, time, page, upgraded, host, path] = value ? fields(value) : [];
  if (
    id === undefined ||
    host === undefined ||
    !(Math.round(Date.now()) - integer(time) < sessionTimeout)
  ) {
    return { id: shortId(), page: 1 };
  }
  const upload =
    path === undefined && host.startsWith("/")
      ? host
      : `https://${path === undefined ? "" : `${path}/`}${host}`;
  return { full: integer(upgraded) !== 0, id, page: integer(page) + 1, upload };
};

/**
 * Keep using the fallback in a session that needed it. Any subdomain can write the
 * cookie, so it only chooses between the addresses of the settings.
 */
export const uploadAddress = (
  { fallback, track, upload }: ClaritySettings,
  visit: Visit
) => (track && fallback && visit.upload === fallback ? fallback : upload);

/** One ID per browser tab. */
export const tabId = (track: boolean) => {
  if (!track) {
    return shortId();
  }
  const id = readStorage("sessionStorage", "_cltk") || shortId();
  writeStorage("sessionStorage", "_cltk", id);
  return id;
};

export const writeVisitor = (
  jar: Jar,
  settings: ClaritySettings,
  visitor: Visitor,
  consented = visitor.consented
) => {
  const year = 365;
  const expiry = Math.ceil((Date.now() + year * day) / day);
  const birth = visitor.birth || (settings.dob ?? 0);
  const current =
    visitor.expiry !== null &&
    Math.abs(expiry - visitor.expiry) < 1 &&
    visitor.consented === consented &&
    visitor.birth === birth;
  if (settings.track && !current) {
    const value = [visitor.id, 2, expiry.toString(36), consented ? 1 : 0];
    jar(visitorCookie, [...value, birth].join("^"), year);
  }
};

export const writeVisit = (
  jar: Jar,
  settings: ClaritySettings,
  visit: Visit
) => {
  if (!settings.track) {
    return;
  }
  // A function receives payloads locally, so there is no address to remember.
  const upload =
    settings.upload === String(settings.upload)
      ? settings.upload.replace("https://", "")
      : "";
  const value = [visit.id, Date.now(), visit.page, settings.lean ? 0 : 1];
  jar(sessionCookie, [...value, upload].join("^"), 1);
};

export const clearCookies = (jar: Jar, visitorToo: boolean) => {
  jar(sessionCookie, "", 0);
  if (visitorToo) {
    jar(visitorCookie, "", 0);
  }
};
