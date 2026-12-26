import { prepareCounter } from "./click-storage.js";
import { limited, prefixOf } from "./clicks.js";
import {
  closest,
  cookieDepth,
  cookieValues,
  defaultScope,
  saveCookie,
} from "./cookies.js";
import type { CookieScope, CookieSettings } from "./cookies.js";
import { newVisitorId } from "./visitor.js";

const sessionLimit = 86_400;
const pattern =
  /^1\.(?<depth>\d+(?:-\d+)?)\.(?<id>\d+\.\d+)(?:\.(?<session>\d+\.\d+)\.(?<used>\d+))?$/u;

interface BrowserCookie {
  /** The random number that joins the advertising hits of this browser. */
  id: string;
  /** The visit that enhanced conversions refer to. */
  session?: string | undefined;
  /** Seconds since the epoch. */
  used: number;
}

const cookieName = (prefix: string) => `${prefix}_au`;
const read = (
  prefix: string,
  scope: CookieScope = defaultScope
): BrowserCookie | undefined => {
  const found = cookieValues(cookieName(prefix)).flatMap((value) => {
    const { depth, id, session, used } = pattern.exec(value)?.groups ?? {};
    return id && depth ? [{ depth, id, session, used: Number(used) || 0 }] : [];
  });
  return closest(found, scope);
};
const secondsNow = () => Math.round(Date.now() / 1000);
/** The random number is followed by the time it was made. */
const startOf = (id: string) => Number(id.split(".")[1]);

const save = (
  { id, session, used }: BrowserCookie,
  settings: CookieSettings
) => {
  const value = [
    "1",
    cookieDepth(settings),
    id,
    ...(session ? [session, used] : []),
  ].join(".");
  return saveCookie(
    cookieName(prefixOf(settings)),
    value,
    limited(settings),
    startOf(id) * 1000
  );
};

export const savedBrowser = (prefix: string, scope?: CookieScope) =>
  read(prefix, scope)?.id;
export const saveBrowser = (id: string, settings: CookieSettings) =>
  save({ id, used: 0 }, settings);
export const keepBrowser = (settings: CookieSettings) => {
  const known = read(prefixOf(settings), settings);
  const { id } = known ?? { id: newVisitorId() };
  // A known cookie is written again, so that it lasts as long as the settings ask.
  save(known ?? { id, used: 0 }, settings);
  prepareCounter(Date.now() + limited(settings).expires * 1000, {
    restart: known === undefined,
  });
  return id;
};

/** The current session of enhanced conversions. It ends after a day. */
export const savedSession = (prefix: string, scope?: CookieScope) => {
  const { session, used = 0 } = read(prefix, scope) ?? {};
  const now = secondsNow();
  return session &&
    now - used <= sessionLimit &&
    now - startOf(session) <= sessionLimit
    ? session
    : undefined;
};
/** Continue the session, or start one. */
export const keepSession = (settings: CookieSettings) => {
  const prefix = prefixOf(settings);
  const session = savedSession(prefix, settings) ?? newVisitorId();
  const id = savedBrowser(prefix, settings) ?? newVisitorId();
  save({ id, session, used: secondsNow() }, settings);
  return session;
};
