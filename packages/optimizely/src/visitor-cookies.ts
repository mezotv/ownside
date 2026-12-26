import { cookieEntries, writeCookie } from "@ownside/core/cookies";

import type { Runtime } from "./runtime.js";

export const cookieNames = {
  optOut: "optimizelyOptOut",
  redirect: "optimizelyRedirectData",
  session: "optimizelySession",
  sessionState: "optimizelySessionState",
  visitor: "optimizelyEndUserId",
};
const testName = "optimizelyDomainTestCookie";
/** Second-level labels such as the "co" in "co.uk". */
const registries = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gov",
  "int",
  "mil",
  "net",
  "org",
]);

export const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
export const rawCookie = (name: string) =>
  cookieEntries().find(([key]) => decode(key) === name)?.[1];
export const getCookie = (name: string) => {
  const value = rawCookie(name);
  return value === undefined ? undefined : decode(value);
};

const write = (name: string, value: string, domain: string, expires: Date) =>
  writeCookie(
    name,
    value,
    `${domain && `domain=${domain};`}path=/;expires=${expires.toUTCString()}`
  );
const suffixes = () => {
  const labels = location.hostname.split(".");
  const list = labels.map((_, index) => labels.slice(index));
  return labels.length === 1
    ? list
    : list.filter(
        (parts) =>
          parts.length > 2 ||
          (parts.length === 2 && !registries.has(parts[0] ?? ""))
      );
};
export const removeCookie = (name: string) => {
  for (const labels of suffixes()) {
    write(name, "null", `.${labels.join(".")}`, new Date(0));
  }
};
/** Remove a cookie also where the browser accepted it for this host only. */
export const forgetCookie = (name: string) => {
  removeCookie(name);
  write(name, "null", "", new Date(0));
};

/** Find the broadest domain that accepts a cookie. */
const findDomain = () => {
  for (const labels of suffixes().toReversed()) {
    const domain = labels.length > 1 ? `.${labels.join(".")}` : labels.join("");
    const value = String(Math.random());
    write(testName, value, domain, new Date(Date.now() + 60_000));
    if (getCookie(testName) === value) {
      removeCookie(testName);
      return domain;
    }
  }
  return "";
};

/** Write a cookie while consent lasts, and check that the browser kept it. */
export const setCookie = (
  runtime: Runtime,
  name: string,
  value: string,
  options: { age?: number; encoded?: boolean } = {}
) => {
  const { cookies, signal } = runtime;
  if (signal.aborted) {
    return;
  }
  cookies.domain ??= findDomain();
  const { age = cookies.age, encoded = false } = options;
  const expires = new Date(Date.now() + age * 1000);
  write(
    name,
    encoded ? value : encodeURIComponent(value),
    cookies.domain,
    expires
  );
  const kept = encoded ? rawCookie(name) : getCookie(name);
  if (kept !== value) {
    throw new Error(
      kept
        ? `Expected "${value}" for "${name}", got "${kept}"`
        : `Failed to set cookie "${name}"`
    );
  }
};
