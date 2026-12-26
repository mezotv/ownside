import { randomId } from "@ownside/core/crypto";

import { day, minutes } from "./analytics-cookies.js";
import type { AnalyticsCookies } from "./analytics-cookies.js";

const visitorCookie = "__hstc";
const idCookie = "hubspotutk";
const visitCookie = "__hssc";
const restartCookie = "__hssrc";
const lifetime = 180;

interface VisitorStart {
  current?: string;
  domain?: string;
  id?: string;
  initial?: string;
  previous?: string;
  /** The value came from this browser's own cookies. */
  recovered?: boolean;
  returning?: boolean;
  sessions?: number;
}
/** The state of the `__hstc` cookie. */
export const createVisitor = (
  cookies: AnalyticsCookies,
  start: VisitorStart = {}
) => {
  const now = String(Date.now());
  const isReturning = start.returning ?? false;
  const id = start.id ? start.id.toLowerCase() : randomId().replaceAll("-", "");
  const initial = start.initial || now;
  let domain = start.domain && !start.recovered ? start.domain : cookies.hash;
  let previous = start.previous || now;
  let current = start.current || now;
  let sessions = start.sessions || 1;
  const text = () =>
    [domain, id, initial, previous, current, sessions].join(".");
  return {
    get domain() {
      return domain;
    },
    id,
    isNew: !isReturning,
    recovered: start.recovered ?? false,
    resetDomain() {
      domain = cookies.hash;
    },
    /** Count another visit. */
    rotate(time: string) {
      previous = current || time;
      current = time;
      sessions += 1;
    },
    /** With an opt-in banner, a known visitor's cookies keep their first expiry date. */
    save(isOptIn: boolean, isAllowed: boolean) {
      const isKept = isReturning && isOptIn;
      if (isKept && !isAllowed) {
        return;
      }
      const age = isKept ? Math.floor((Date.now() - Number(initial)) / day) : 0;
      cookies.set(visitorCookie, text(), (lifetime - age) * day);
      cookies.set(idCookie, id, (lifetime - age) * day);
    },
    get text() {
      return text();
    },
  };
};
export type Visitor = ReturnType<typeof createVisitor>;

/** Read a visitor from the cookie, from a link, or from a bare ID. */
export const readVisitor = (
  cookies: AnalyticsCookies,
  text?: string,
  isForced = false
): Visitor => {
  const parts = (text || cookies.get(visitorCookie)).split(".");
  const [domain = "", id = "", initial = "", previous = "", current = ""] =
    parts;
  if (parts.length === 6 && id) {
    return createVisitor(cookies, {
      current,
      domain,
      id,
      initial,
      previous,
      recovered: !text,
      returning: true,
      sessions: Math.trunc(Number(parts[5])),
    });
  }
  return createVisitor(
    cookies,
    parts.length === 1 && domain ? { id: domain, recovered: !isForced } : {}
  );
};

/** The state of the `__hssc` cookie. */
export const createVisit = (
  cookies: AnalyticsCookies,
  from: {
    domain?: string;
    recovered?: boolean;
    start?: string;
    views?: string;
  } = {}
) => {
  let domain = from.domain && !from.recovered ? from.domain : cookies.hash;
  // A cookie holds text. HubSpot joins the counts of a link and of a cookie as text.
  let views = from.views || "1";
  let start = from.start || String(Date.now());
  return {
    get domain() {
      return domain;
    },
    increment() {
      views = String(Math.trunc(Number(views)) + 1);
    },
    /** Continue a visit that began on another site. */
    merge(other: { start: string; views: string }) {
      if (other.start && other.start < start) {
        ({ start } = other);
      }
      views += other.views;
    },
    recovered: from.recovered ?? false,
    resetDomain() {
      domain = cookies.hash;
    },
    save() {
      cookies.set(restartCookie, "1");
      cookies.set(visitCookie, [domain, views, start].join("."), minutes(30));
    },
    get start() {
      return start;
    },
    get text() {
      return [domain, views, start].join(".");
    },
    get views() {
      return views;
    },
  };
};
export type Visit = ReturnType<typeof createVisit>;

/** Read a visit from the cookie or from a link. */
export const readVisit = (
  cookies: AnalyticsCookies,
  text?: string,
  isContinued = false
): Visit => {
  if (!text && cookies.get(restartCookie) !== "1") {
    return createVisit(cookies);
  }
  const parts = (text || cookies.get(visitCookie)).split(".");
  const [domain = "", views = "", start = ""] = parts;
  if (parts.length !== 3) {
    return createVisit(cookies);
  }
  const visit = createVisit(cookies, {
    domain,
    recovered: !text || isContinued,
    start,
    views,
  });
  return visit;
};

export const savedVisitor = (cookies: AnalyticsCookies) => ({
  visit: cookies.get(visitCookie),
  visitor: cookies.get(visitorCookie),
});
export const forgetVisitor = (cookies: AnalyticsCookies) => {
  for (const name of [visitorCookie, idCookie, restartCookie, visitCookie]) {
    cookies.remove(name);
  }
};
/** An ID from the time before `__hstc`. */
export const oldVisitorId = (cookies: AnalyticsCookies, onPage?: string) => {
  const id = cookies.get(idCookie) || onPage;
  return id && /[\da-f]{32}/u.test(id) && !cookies.get(visitorCookie)
    ? id
    : undefined;
};
