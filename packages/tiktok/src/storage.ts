import {
  readCookie as cookie,
  cookieEntries,
  cookieDomains,
  writeCookie,
} from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";

import type { Command } from "./types.js";

const alphabet =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
export const random = (length: number, characters = alphabet) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) =>
    characters.charAt(byte % characters.length)
  ).join("");
const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const anonymous = () => {
  const time = Date.now();
  let stamp = "";
  for (let i = 9; i >= 0; i -= 1) {
    stamp += crockford.charAt(Math.floor(time / 32 ** i) % 32);
  }
  return `${stamp}${random(16, crockford)}_.tt.1.${time}`;
};
const setCookie = (
  name: string,
  value: string,
  days: number,
  encoded = encodeURIComponent(value)
) => {
  const host = location.hostname;
  // The click cookie leaves SameSite to the browser. Engines report different defaults.
  const sameSite = name === "ttclid" ? "" : "; SameSite=Lax";
  const domains = host.includes(".") ? cookieDomains(host) : [host];
  for (const domain of domains) {
    writeCookie(
      name,
      encoded,
      `Domain=.${domain}; Path=/; Max-Age=${days * 86_400}${sameSite}`
    );
    if (value && cookie(name) === value) {
      return;
    }
  }
};
const stored = (key: string) => readStorage("sessionStorage", key);
const save = (key: string, value: string) =>
  writeStorage("sessionStorage", key, value);
const sessionPattern = /^"[\da-f-]{36}::[\w-]{20}"$/iu;
/** Read a parameter the way the pixel does: the last query value, then the fragment. */
const parameter = (address: string, name: string) => {
  try {
    const url = new URL(address);
    const values = url.searchParams.getAll(name);
    return values.length
      ? values.at(-1)
      : new URLSearchParams(url.hash).get(name);
  } catch {
    return null;
  }
};
const observed = /\.\d{13}$/u;
const mobile = /iPhone|iPad|iPod|Android|Mobile/iu;
export const createSession = (href: string, referrer = "") => {
  const platform = mobile.test(navigator.userAgent) ? "mobile" : "pc";
  save("tt_appInfo", JSON.stringify({ platform }));
  const id = randomId();
  const cached = stored("tt_sessionId");
  const sessionId =
    cached && sessionPattern.test(cached)
      ? cached.slice(1, -1)
      : `${id}::${random(20)}`;
  save("tt_sessionId", JSON.stringify(sessionId));
  const incoming = parameter(href, "ttclid") || parameter(referrer, "ttclid");
  let callback = cookie("ttclid");
  if (incoming) {
    // The same click can arrive again through the referrer. Keep its first timestamp.
    if (callback?.replace(observed, "") !== incoming) {
      callback = `${incoming}.${Date.now()}`;
      setCookie("ttclid", callback, 1);
    }
    save("tt_adInfo", JSON.stringify({ callback }));
  }
  const existing = stored("tt_pixel_session_index");
  const index = existing
    ? Number(/"index":(?<index>\d+)/u.exec(existing)?.groups?.index ?? -1) + 1
    : 0;
  save("tt_pixel_session_index", JSON.stringify({ index, main: index }));
  const page = `${id}-${random(5)}.${index}`;
  const load = randomId();
  return {
    callback,
    pageId: (navigation: number) => `${page}.${navigation}::${load}`,
    platform,
    sessionId,
  };
};
export const getAnonymous = () => {
  const value = cookie("_ttp") || anonymous();
  setCookie("_ttp", value, 90);
  return value;
};
const visitPattern =
  /^(?<session>\d+::[\w-]{20})\.(?<count>\d+)\.(?<seen>\d+)\.(?<engaged>[01])/u;
const visitTimeout = 1_800_000;
/** Continue the visit that a cookie describes, or start one after 30 idle minutes. */
const touchVisit = (name: string) => {
  const now = Date.now();
  const saved = cookieEntries().findLast(([key]) => key === name)?.[1];
  const previous = visitPattern.exec(saved ?? "")?.groups;
  const started = !previous || now - Number(previous.seen) > visitTimeout;
  const count = Number(previous?.count ?? 0) + Number(started);
  const session =
    started || !previous?.session ? `${now}::${random(20)}` : previous.session;
  const engaged = started ? "0" : previous?.engaged;
  const value = `${session}.${count}.${now}.${engaged}`;
  setCookie(name, value, 90, value);
  return { count, session, started };
};
export const touchVisits = (pixelId: string) => ({
  pixel: touchVisit(`ttcsid_${pixelId}`),
  site: touchVisit("ttcsid"),
});
const clearVisits = () => {
  for (const [name] of cookieEntries()) {
    if (name === "ttcsid" || name.startsWith("ttcsid_")) {
      setCookie(name, "", 0);
    }
  }
};
/** Whether the last cookie choice in these commands is a refusal. */
export const endsRefusingCookies = (commands: Command[]) =>
  commands.findLast(
    ([name]) => name === "enableCookie" || name === "disableCookie"
  )?.[0] === "disableCookie";
export const storeCookiePreference = (enabled: boolean) => {
  setCookie("_tt_enable_cookie", enabled ? "1" : "0", 90);
  if (!enabled) {
    setCookie("_ttp", "", 0);
    clearVisits();
  }
};
export const refusesCookies = () => cookie("_tt_enable_cookie") === "0";
/** Deletes everything stored for the visitor, but keeps a refusal of cookies. */
export const clearIdentifiers = () => {
  setCookie("_ttp", "", 0);
  setCookie("ttclid", "", 0);
  clearVisits();
  if (!refusesCookies()) {
    setCookie("_tt_enable_cookie", "", 0);
  }
  for (const key of [
    "tt_adInfo",
    "tt_appInfo",
    "tt_pixel_session_index",
    "tt_sessionId",
  ]) {
    writeStorage("sessionStorage", key, null);
  }
};
export const notifyCookiePreference = async (enabled: boolean) => {
  const suffix = enabled ? "enable_cookie" : "disable_cookie";
  // The endpoint can return JS. Use a non-executing request and ignore its response.
  try {
    await fetch(`https://analytics.tiktok.com/i18n/pixel/${suffix}`, {
      credentials: "include",
      keepalive: true,
      mode: "no-cors",
    });
  } catch {
    // Blocked network requests should not interrupt the application.
  }
};
export const hasCookies = () => cookie("_tt_enable_cookie") === "1";
