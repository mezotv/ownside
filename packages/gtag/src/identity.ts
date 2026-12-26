import type { Context } from "./context.js";
import type { CookieSettings } from "./cookies.js";
import { randomInteger } from "./encoding.js";
import type { Engagement } from "./engagement.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { isGiven, isTrue, textOfValue } from "./values.js";
import {
  linkedSession,
  newVisitorId,
  parseLinkedSession,
  readSession,
  readVisitor,
  saveSession,
  saveVisitor,
  sessionCookie,
} from "./visitor.js";
import type { Session } from "./visitor.js";

interface SharedVisitor {
  from_cookie?: boolean;
  vid?: string;
}
interface VisitorHost extends Window {
  gaGlobal?: SharedVisitor;
}

export interface Visit {
  /** The previous version of the session cookie, when there was one. */
  cookie?: string | undefined;
  /** This property has not seen the visitor before. */
  firstVisit: boolean;
  /** The visitor ID was made for this event. */
  newVisitor: boolean;
  session: Session;
  sessionStart: boolean;
  visitorId: string;
}

export interface IdentityOptions {
  /** The property keeps a second identifier for signed-in visitors. */
  enhanced: (event: TagEvent) => boolean;
  property: string;
  sessionMinutes: number;
  /** Merchant accounts and properties without this feature leave it off. */
  stitches: boolean;
}

const seconds = (time: number) => Math.floor(time / 1000);
const clamp = (minutes: number) => Math.min(475, Math.max(5, minutes || 30));
const defaultLifetime = 63_072_000;

export const cookieSettings = (event: TagEvent): CookieSettings => {
  const text = (name: string, fallback: string) => {
    const value = valueOf(event, name);
    return isGiven(value) ? textOfValue(value) : fallback;
  };
  const expires = Number(valueOf(event, "cookie_expires") ?? defaultLifetime);
  return {
    domain: text("cookie_domain", "auto"),
    expires: Number.isNaN(expires) ? defaultLifetime : expires,
    flags: text("cookie_flags", ""),
    path: text("cookie_path", "/"),
    prefix: text("cookie_prefix", ""),
  };
};

const alternative = (event: TagEvent) =>
  textOfValue(valueOf(event, "cookie_name"));

/** A page or its configuration can replace the session values. */
const override = (event: TagEvent, current: Session) => {
  const read = (name: string) => {
    const value = valueOf(event, name);
    return isGiven(value) ? textOfValue(value) : undefined;
  };
  current.id = read("session_id") ?? current.id;
  current.number = Number(read("session_number") ?? current.number);
  const engaged = read("session_engaged");
  current.engaged =
    engaged === undefined
      ? current.engaged
      : isTrue(engaged) || engaged === "1";
};

/** The visitor and session of one property, in cookies or only in memory. */
export const identity = (
  { consent, linker, signal }: Pick<Context, "consent" | "linker" | "signal">,
  engagement: Engagement,
  { enhanced, property, sessionMinutes, stitches }: IdentityOptions,
  host: VisitorHost = window
) => {
  // Without consent for analytics storage, these stay in memory.
  let session: Session | undefined;
  let visitorId: string | undefined;
  let settings: CookieSettings | undefined;
  let started = false;

  const stored = () => consent.allowed("analytics_storage");
  const share = (id: string) => {
    if (!host.gaGlobal) {
      host.gaGlobal = {};
      signal.addEventListener(
        "abort",
        () => Reflect.deleteProperty(host, "gaGlobal"),
        { once: true }
      );
    }
    const current = host.gaGlobal;
    if (current.vid === undefined || (stored() && !current.from_cookie)) {
      current.vid = id;
      current.from_cookie = stored();
    }
  };
  const find = (event: TagEvent, cookies: CookieSettings) => {
    const supplied = valueOf(event, "client_id");
    if (isGiven(supplied)) {
      return textOfValue(supplied);
    }
    return (
      (stored()
        ? readVisitor(cookies.prefix, cookies, alternative(event))
        : "") ||
      visitorId ||
      (!host.gaGlobal?.from_cookie || stored() ? host.gaGlobal?.vid : "")
    );
  };

  const begin = (event: TagEvent, previous: Session | undefined) => {
    const time = seconds(event.at);
    const minutes = Number(
      valueOf(event, "session_duration") ?? sessionMinutes
    );
    const current: Session = previous ?? {
      engaged: false,
      id: `${time}`,
      joinTimer: 0,
      lastSeen: time,
      number: 1,
      signedIn: false,
    };
    const expired = time > current.lastSeen + clamp(minutes) * 60;
    current.joinTimer = Math.max(
      0,
      current.joinTimer - Math.max(0, time - current.lastSeen)
    );
    if (expired) {
      current.id = `${time}`;
      current.number += 1;
      current.engaged = false;
      delete current.enhancedId;
    }
    current.lastSeen = time;
    const firstVisit = previous === undefined;
    return { current, firstVisit, sessionStart: expired || firstVisit };
  };
  const engage = (event: TagEvent, current: Session, sessionStart: boolean) => {
    const threshold = Number(valueOf(event, "session_engaged_time") ?? 10_000);
    if (sessionStart) {
      engagement.restart();
    } else if (event.name === "page_view" || engagement.total > threshold) {
      current.engaged = true;
    }
  };
  const enhance = (event: TagEvent, current: Session) => {
    current.signedIn = stitches && isGiven(valueOf(event, "user_id"));
    if (enhanced(event)) {
      current.enhancedId ??= `${randomInteger()}`;
    }
  };

  return {
    /** Take over the values that a decorated link carried. */
    accept(event: TagEvent) {
      const cookies = cookieSettings(event);
      const values = linker.incoming();
      const id = values[`${cookies.prefix}_ga`];
      const linked = values[sessionCookie(cookies.prefix, property)];
      if (id) {
        visitorId = id;
        if (stored()) {
          saveVisitor(id, cookies);
        }
      }
      if (linked) {
        session = parseLinkedSession(linked) ?? session;
        if (session && stored()) {
          saveSession(session, property, cookies);
        }
      }
      return Boolean(id && linked);
    },
    /** The values that a decorated link carries to another domain. */
    decoration(prefix = settings?.prefix ?? "") {
      const id = stored() ? readVisitor(prefix, settings) : visitorId;
      const current = stored()
        ? readSession(prefix, property)?.session
        : session;
      return {
        [`${prefix}_ga`]: id,
        [sessionCookie(prefix, property)]: current && linkedSession(current),
      };
    },
    /** Drop everything that is only in memory. */
    forget() {
      session = undefined;
      visitorId = undefined;
      host.gaGlobal = {};
    },
    get id() {
      return visitorId;
    },
    /** Move the visitor from memory to cookies. Existing cookies win. */
    persist() {
      const temporary = { enhancedId: session?.enhancedId, visitorId };
      if (settings && visitorId && session) {
        visitorId = readVisitor(settings.prefix, settings) ?? visitorId;
        session = readSession(settings.prefix, property)?.session ?? session;
        saveVisitor(visitorId, settings);
        saveSession(session, property, settings);
        share(visitorId);
      }
      return temporary;
    },
    /** Store the visitor and session after an event has been accepted. */
    save(event: TagEvent) {
      if (settings && session && visitorId && stored()) {
        const keeps =
          valueOf(event, "cookie_update") === false &&
          readVisitor(settings.prefix, settings, alternative(event)) ===
            visitorId;
        if (!keeps) {
          saveVisitor(visitorId, settings);
        }
        saveSession(session, property, settings);
      }
      if (visitorId) {
        share(visitorId);
      }
    },
    get session() {
      return session;
    },
    /** Forget the session in memory. The cookie still continues it. */
    suspend() {
      session = undefined;
    },
    visit(event: TagEvent): Visit {
      const cookies = cookieSettings(event);
      settings = cookies;
      const known = find(event, cookies);
      const id = known || newVisitorId(event.at);
      visitorId = id;
      const cookie =
        known && stored() ? readSession(cookies.prefix, property) : undefined;
      const { current, firstVisit, sessionStart } = begin(
        event,
        known ? (cookie?.session ?? session) : undefined
      );
      engage(event, current, sessionStart);
      enhance(event, current);
      if (!started) {
        override(event, current);
      }
      started = true;
      session = current;
      return {
        cookie: cookie?.version,
        firstVisit,
        newVisitor: !known,
        session: current,
        sessionStart,
        visitorId: id,
      };
    },
  };
};
export type Identity = ReturnType<typeof identity>;
