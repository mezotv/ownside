import { writeCookie } from "@ownside/core/cookies";

import type { Page } from "./page.js";
import { escapeText, unescapeText } from "./tracker-text.js";
import type { Tracker } from "./tracker-types.js";

const emptyMark = "[[B]]";
const address = /^(?:(?:\d{1,3}\.){3}\d{1,3}|(?:[a-f\d:]+:+)+[a-f\d]+)$/u;

interface Attributes {
  domain?: string;
  expires?: Date | undefined;
  secure: boolean;
}
const store = (
  name: string,
  value: string,
  { domain, expires, secure }: Attributes
) =>
  writeCookie(
    escapeText(name),
    escapeText(value === "" ? emptyMark : value),
    [
      "path=/",
      expires && `expires=${expires.toUTCString()}`,
      domain && `domain=${domain}`,
      secure && "secure",
    ]
      .filter(Boolean)
      .join("; ")
  );

export type Lifetime = Date | 0 | 1 | undefined;

const expiry = (value: string, lifetime: Lifetime, configured: string) => {
  if (!lifetime || configured === "SESSION") {
    return;
  }
  const seconds = value === "" ? -60 : Math.trunc(Number(configured));
  if (seconds) {
    return new Date(Date.now() + seconds * 1000);
  }
  if (lifetime === 1) {
    const date = new Date();
    date.setFullYear(date.getFullYear() + 2);
    return date;
  }
  return lifetime;
};

const read = (name: string) => {
  const start = `${escapeText(name)}=`;
  const found = document.cookie
    .split("; ")
    .find((pair) => pair.startsWith(start));
  const value = unescapeText(found?.slice(start.length) ?? "");
  return value === emptyMark ? "" : value;
};

/** Cookies of the tracker. They follow `cookieLifetime` and `cookieDomainPeriods`. */
export const trackerCookies = ({ signal }: Page, tracker: Tracker) => {
  let domain: string | undefined;
  const secure = () => Boolean(tracker.writeSecureCookies);
  /** The browser refuses cookies for a public suffix, which tells how long it is. */
  const registrablePeriods = (host: string) => {
    const labels = host.split(".");
    const candidates = labels.map((_, index) =>
      labels.slice(-index - 1).join(".")
    );
    const accepted = candidates.findIndex((candidate) => {
      store("s_ac", "1", {
        domain: candidate,
        secure: secure(),
      });
      const worked = Boolean(read("s_ac"));
      if (worked) {
        store("s_ac", "", {
          domain: candidate,
          expires: new Date(0),
          secure: secure(),
        });
      }
      return worked;
    });
    return accepted === -1 ? labels.length : accepted + 1;
  };
  const cookieDomain = () => {
    const host = location.hostname;
    if (domain === undefined && host && !address.test(host)) {
      const configured =
        tracker.fpCookieDomainPeriods || tracker.cookieDomainPeriods;
      const periods = Math.max(
        2,
        Math.trunc(Number(configured || registrablePeriods(host))) || 2
      );
      const labels = host.split(".");
      domain =
        labels.length > periods ? `.${labels.slice(-periods).join(".")}` : host;
    }
    return domain ?? "";
  };
  return {
    read,
    write(name: string, value: string | number, lifetime?: Lifetime) {
      const configured = String(tracker.cookieLifetime || "").toUpperCase();
      const text = String(value);
      if (signal.aborted || !name || configured === "NONE") {
        return false;
      }
      store(name, text, {
        domain: cookieDomain(),
        expires: expiry(text, lifetime, configured),
        secure: secure(),
      });
      return read(name) === text;
    },
  };
};
export type TrackerCookies = ReturnType<typeof trackerCookies>;
