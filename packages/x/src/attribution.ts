import {
  cookieDomains,
  cookieEntries,
  writeCookie as storeCookie,
} from "@ownside/core/cookies";

import { VERSION } from "./parameters.js";
import type { XPixelEvent } from "./parameters.js";

interface CookiePage {
  cookie: string;
  location: Pick<Location, "search" | "hostname">;
  referrer: string;
}

interface XSession {
  id: string;
  ct: number;
  ts: number;
}

const randomPart = function randomPart() {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return Math.floor((value / 2 ** 32) * 999_999_000);
};
const readCookie = function readCookie(doc: CookiePage, key: string) {
  try {
    let last: string | undefined;
    for (const [name, value] of cookieEntries(doc)) {
      if (name.toLowerCase() === key) {
        last = value;
      }
    }
    return last === undefined ? undefined : decodeURIComponent(last);
  } catch {
    // Some browser contexts deny access to cookies.
  }
};
const writeCookie = function writeCookie(
  doc: CookiePage,
  key: string,
  value: string
) {
  try {
    for (const domain of cookieDomains(doc.location.hostname)) {
      storeCookie(
        key,
        encodeURIComponent(value),
        `domain=.${domain};max-age=33696000;secure;samesite=Strict;path=/`,
        doc
      );
      if (readCookie(doc, key) === value) {
        return;
      }
    }
  } catch {
    // Some browser contexts deny access to cookies.
  }
};

export const clearAttribution = function clearAttribution(doc: CookiePage) {
  for (const domain of cookieDomains(doc.location.hostname)) {
    for (const key of ["_twclid", "_twpid", "_twsid"]) {
      storeCookie(
        key,
        "",
        `domain=.${domain};max-age=0;secure;samesite=Strict;path=/`,
        doc
      );
    }
  }
};

export const readSession = function readSession(
  value: string
): XSession | undefined {
  try {
    const [id, count, time, ...rest] = value.split(".");
    const session: XSession = value.startsWith("{")
      ? JSON.parse(value)
      : { ct: Number(count), id: id ?? "", ts: Number(time) };
    if (
      rest.length === 0 &&
      session.id &&
      session.id === String(session.id) &&
      Number.isFinite(session.ct) &&
      session.ct >= 1 &&
      Number.isFinite(session.ts) &&
      session.ts > 0
    ) {
      return session;
    }
  } catch {
    return undefined;
  }
  return undefined;
};

const getClickId = function getClickId(doc: CookiePage) {
  try {
    const record: { twclid?: string } = JSON.parse(
      decodeURIComponent(readCookie(doc, "_twclid") ?? "")
    );
    if (record.twclid && record.twclid === String(record.twclid)) {
      return record.twclid;
    }
  } catch {
    // Invalid or absent attribution cookies carry no click ID.
  }
};
const queryClick = function queryClick(query: string) {
  return query
    .split("&")
    .find((item) => item.startsWith("twclid="))
    ?.split("=")[1];
};

const clickInfo = (doc: CookiePage) => {
  const href = queryClick(doc.location.search.slice(1));
  const ref = queryClick(doc.referrer.split("#")[0]?.split("?")[1] ?? "");
  const saved = getClickId(doc);
  let source = 2;
  if (href) {
    source = 1;
  } else if (ref) {
    source = 4;
  }
  return { click: href || ref || saved, saved, source };
};

export const attribution = function attribution(
  doc: CookiePage,
  canWrite: () => boolean
) {
  let browser: XPixelEvent | undefined;
  let session: XSession | undefined;
  return (includeClick: boolean, now = Date.now()) => {
    const old = readSession(readCookie(doc, "_twsid") ?? "") ?? session;
    const start = !old || now - old.ts > 1_800_000;
    session = start
      ? { ct: (old?.ct ?? 0) + 1, id: `${now}-${randomPart()}`, ts: now }
      : { ...old, ts: now };
    if (!browser) {
      const existing = readCookie(doc, "_twpid");
      browser = {
        tw_pid_src: existing ? 2 : 1,
        twpid: existing || `tw.${now}.${randomPart()}${randomPart()}`,
      };
    }
    const result: XPixelEvent = {
      ...browser,
      tw_session_count: session.ct,
      tw_session_id: session.id,
    };
    if (start) {
      result.tw_session_start = "1";
    }
    const { click, source, saved } = clickInfo(doc);
    if (includeClick && click) {
      result.twclid = click;
      result.tw_clid_src = source;
    }
    if (canWrite()) {
      writeCookie(doc, "_twsid", `${session.id}.${session.ct}.${now}`);
      if (browser.tw_pid_src === 1) {
        writeCookie(doc, "_twpid", String(browser.twpid));
      }
      if (click && click !== saved) {
        writeCookie(
          doc,
          "_twclid",
          JSON.stringify({
            pixelVersion: VERSION,
            source,
            timestamp: String(now),
            twclid: click,
          })
        );
      }
    }
    return result;
  };
};
