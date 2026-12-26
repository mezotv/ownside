import { cookieDomains, readCookie, writeCookie } from "@ownside/core/cookies";
import { md5Hex } from "@ownside/core/digests";

import type { PageState } from "./page.js";

const visitorCookie = "__adroll_fpc";
const eventCookie = "__ar_v4";
/** When the banner was last answered. */
export const bannerSeenKey = "__adroll_tcf_banner_seen";
const hour = 3_600_000;
const retention = { events: 8760, segment: 720, visitor: 8766 };

/** Without hours, the cookie lasts until the browser closes. */
export const setCookie = (
  name: string,
  value: string,
  hours?: number,
  domain = location.hostname
) => {
  const expiry = hours
    ? `expires=${new Date(Date.now() + hours * hour).toUTCString()}; `
    : "";
  writeCookie(
    name,
    escape(value),
    `${expiry}path=/; domain=${domain}; samesite=lax`
  );
};
export const deleteCookie = (name: string, domain?: string) =>
  setCookie(name, "", -retention.events, domain);

/** Delete a cookie, whichever domain of this site it was set for. */
export const forgetCookie = (name: string) => {
  for (const domain of new Set([
    location.hostname,
    ...cookieDomains(location.hostname),
  ])) {
    deleteCookie(name, domain);
  }
};
/** Delete the ID and the visit counts of this and earlier visits. */
export const forgetVisits = () => {
  forgetCookie(visitorCookie);
  forgetCookie(eventCookie);
};

/** Older versions wrote a date where newer ones write a time. */
const upgrade = (stored: string) => {
  const id = stored.replace("-s2-", "-").replace(/-$/u, "");
  const since = id.slice(33);
  if (id.charAt(32) === "-" && /\D/u.test(since)) {
    const time = Date.parse(since);
    return Number.isNaN(time) ? id : `${id.slice(0, 33)}${time}`;
  }
  return id;
};

const pad = (value: number) => String(value).padStart(2, "0");
/** AdRoll counts months from zero in this date. */
const day = (time: number) => {
  const date = new Date(time);
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth())}${pad(date.getUTCDate())}`;
};

const segments = () => (readCookie(eventCookie) ?? "").split("|");
const saveSegments = (entries: string[]) =>
  setCookie(eventCookie, entries.join("|"), retention.events);

export const createVisitor = ({ globals }: PageState) => {
  let generated = false;
  let fallback: string | undefined;
  const domain = () => globals.__adroll_consent_data?.etld ?? undefined;
  const read = () => {
    const stored = readCookie(visitorCookie) || fallback;
    return stored ? upgrade(stored) : undefined;
  };
  const store = (id: string) => {
    const shared = domain();
    if (shared && location.hostname !== shared) {
      deleteCookie(visitorCookie);
    }
    setCookie(visitorCookie, id, retention.visitor, shared);
  };
  return {
    /** Create the first-party ID, or renew the one that exists. */
    ensure() {
      const known = read();
      generated = known === undefined;
      const seed = `${Date.now()}${Math.round(1e11 * Math.random())}${navigator.userAgent.toLowerCase()}${document.referrer}`;
      const id = known ?? `${md5Hex(seed)}-${Date.now()}`;
      store(id);
      fallback = known;
      return id;
    },
    forget() {
      forgetVisits();
      fallback = undefined;
    },
    forgetVisits: () => deleteCookie(eventCookie),
    /** Whether this page created the ID. */
    get isNew() {
      return generated;
    },
    read,
    /** Count this visit for the advertiser or the pixel. */
    recordVisit(id: string) {
      const entries = segments();
      const known = entries.some((entry) => entry.includes(id));
      const next = entries.map((entry) => {
        const [name, date, count = "0"] = entry.split(":");
        return name === id
          ? [name, date, Math.trunc(Number(count)) + 1].join(":")
          : entry;
      });
      if (!known) {
        const expiry = day(Date.now() + retention.segment * hour);
        next.push([id, expiry, 1].join(":"));
      }
      saveSegments(next);
    },
    /** Drop expired visits and describe the others. */
    visits() {
      const today = day(Date.now());
      const kept = segments().filter(
        (entry) => (entry.split(":")[1] ?? "") > today
      );
      saveSegments(kept.toReversed());
      return kept
        .map((entry) => {
          const [name, , count] = entry.split(":");
          return `${name}:${count}`;
        })
        .join("|");
    },
  };
};
export type Visitor = ReturnType<typeof createVisitor>;

export const cookiesWork = () => {
  setCookie("_te_", "1", retention.events);
  const works = readCookie("_te_") === "1";
  deleteCookie("_te_");
  return works;
};
