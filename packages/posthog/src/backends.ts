import { cookieDomains, readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { createId } from "./identifiers.js";

export interface CookieScope {
  days: number;
  secure: boolean;
  shared: boolean;
}

/** A place that keeps one text value per name. */
export interface Backend {
  readonly kind: "cookie" | "localStorage" | "memory" | "sessionStorage";
  read: (name: string) => string | null;
  write: (name: string, value: string, scope: CookieScope) => boolean;
  remove: (name: string) => void;
}

const loopback = new Set(["localhost", "127.0.0.1"]);
let sharedDomain: string | undefined;

/** Find the widest domain that accepts a cookie. Browsers reject public suffixes. */
const findSharedDomain = (hostname = location.hostname) => {
  if (sharedDomain !== undefined) {
    return sharedDomain;
  }
  if (loopback.has(hostname)) {
    return "";
  }
  const probe = `dmn_chk_${createId()}`;
  const accepted = cookieDomains(hostname, 1).find((domain) => {
    const attributes = `domain=.${domain}; path=/`;
    writeCookie(probe, "1", `${attributes}; max-age=3`);
    const works = readCookie(probe) === "1";
    if (works) {
      writeCookie(probe, "1", `${attributes}; max-age=0`);
    }
    return works;
  });
  sharedDomain = accepted ?? "";
  return sharedDomain;
};

const cookieAttributes = ({ days, secure, shared }: CookieScope) => {
  const parts = ["SameSite=Lax", "path=/"];
  const domain = shared ? findSharedDomain() : "";
  if (domain) {
    parts.push(`domain=.${domain}`);
  }
  if (days) {
    parts.push(
      `expires=${new Date(Date.now() + days * 86_400_000).toUTCString()}`
    );
  }
  if (secure) {
    parts.push("secure");
  }
  return parts.join("; ");
};

export const cookieBackend: Backend = {
  kind: "cookie",
  read: (name) => readCookie(name) ?? null,
  remove(name) {
    if (readCookie(name) === undefined) {
      return;
    }
    for (const shared of [false, true]) {
      writeCookie(
        name,
        "",
        cookieAttributes({ days: -1, secure: false, shared })
      );
    }
  },
  write: (name, value, scope) =>
    writeCookie(name, encodeURIComponent(value), cookieAttributes(scope)),
};

const webBackend = (area: "localStorage" | "sessionStorage"): Backend => ({
  kind: area,
  read: (name) => readStorage(area, name),
  remove: (name) => {
    writeStorage(area, name, null);
  },
  write: (name, value) => writeStorage(area, name, value),
});
export const localBackend = webBackend("localStorage");
export const sessionBackend = webBackend("sessionStorage");

const memory = new Map<string, string>();
export const memoryBackend: Backend = {
  kind: "memory",
  read: (name) => memory.get(name) ?? null,
  remove: (name) => {
    memory.delete(name);
  },
  write: (name, value) => {
    memory.set(name, value);
    return true;
  },
};

/** Check that a backend keeps data. Private windows and policies can disable any of them. */
export const isUsable = (backend: Backend) => {
  if (backend.kind === "memory") {
    return true;
  }
  const name =
    backend.kind === "cookie"
      ? `__ph_cookie_support_${createId()}`
      : "__ph_storage_support__";
  backend.write(name, "xyz", { days: 0, secure: false, shared: false });
  const works = backend.read(name) === "xyz";
  backend.remove(name);
  return works;
};
