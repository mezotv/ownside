import {
  closest,
  cookieDepth,
  cookieValues,
  defaultScope,
  saveCookie,
} from "./cookies.js";
import type { CookieScope, CookieSettings } from "./cookies.js";
import { randomInteger } from "./encoding.js";

export interface Session {
  engaged: boolean;
  /** Links the visits of a signed-in visitor. Undefined until stitching is on. */
  enhancedId?: string;
  id: string;
  /** Seconds since the epoch. */
  lastSeen: number;
  /** Seconds left before the advertising audience request may repeat. */
  joinTimer: number;
  number: number;
  signedIn: boolean;
}

export const newVisitorId = (now = Date.now()) =>
  `${randomInteger()}.${Math.round(now / 1000)}`;

const visitorCookie = (prefix: string) => `${prefix}_ga`;
export const sessionCookie = (prefix: string, property: string) =>
  `${prefix}_ga_${property.replace(/^(?:G|MC)-/u, "")}`;

export const readVisitor = (
  prefix: string,
  scope: CookieScope = defaultScope,
  alternative?: string
) => {
  const names = [visitorCookie(prefix), alternative ?? ""];
  for (const name of names) {
    const found = cookieValues(name).flatMap((value) => {
      const { depth, id } =
        /^GA1\.(?<depth>[\d-]+)\.(?<id>.+)$/u.exec(value)?.groups ?? {};
      return depth && id ? [{ depth, id }] : [];
    });
    const cookie = closest(found, scope);
    if (cookie) {
      return cookie.id;
    }
  }
};

export const saveVisitor = (id: string, settings: CookieSettings) =>
  saveCookie(
    visitorCookie(settings.prefix),
    `GA1.${cookieDepth(settings)}.${id}`,
    settings
  );

const fieldNames = new Map(
  Object.entries({
    g: "engaged",
    h: "enhancedId",
    j: "joinTimer",
    l: "signedIn",
    o: "number",
    s: "id",
    t: "lastSeen",
  })
);

// The first format has seven positions, the second has one letter per field.
const fieldsOfCookie = (version: string, body: string) => {
  if (version === "GS1") {
    const [id, number, engaged, lastSeen, joinTimer, signedIn, enhancedId] =
      body.split(".");
    return { engaged, enhancedId, id, joinTimer, lastSeen, number, signedIn };
  }
  return Object.fromEntries(
    body
      .split("$")
      .map((part) => [fieldNames.get(part.charAt(0)) ?? "", part.slice(1)])
  );
};

export type SessionProblem = "format" | "number" | "time";

export const parseSession = (value: string) => {
  const match = /^(?<version>GS[12])\.[\d-]+\.(?<body>.+)$/u.exec(
    value
  )?.groups;
  if (!match?.version || !match.body) {
    return;
  }
  const fields = fieldsOfCookie(match.version, match.body);
  const number = Number(fields.number);
  const lastSeen = Number(fields.lastSeen);
  const joinTimer = Number(fields.joinTimer ?? 0);
  if (!fields.id || !number || !lastSeen || Number.isNaN(joinTimer)) {
    return { version: match.version };
  }
  const session: Session = {
    engaged: Boolean(Number(fields.engaged)),
    id: fields.id,
    joinTimer,
    lastSeen,
    number,
    signedIn: fields.signedIn === "1",
  };
  if (fields.enhancedId && fields.enhancedId !== "0") {
    session.enhancedId = fields.enhancedId;
  }
  return { session, version: match.version };
};

const bodyOf = (session: Session) =>
  [
    `s${session.id}`,
    `o${session.number}`,
    `g${session.engaged ? 1 : 0}`,
    `t${session.lastSeen}`,
    `j${session.joinTimer}`,
    `l${session.signedIn ? 1 : 0}`,
    `h${session.enhancedId ?? 0}`,
  ].join("$");

export const readSession = (prefix: string, property: string) => {
  const found = cookieValues(sessionCookie(prefix, property)).flatMap(
    (value) => parseSession(value) ?? []
  );
  return found.toSorted(
    (left, right) =>
      (right.session?.lastSeen ?? 0) - (left.session?.lastSeen ?? 0)
  )[0];
};

export const saveSession = (
  session: Session,
  property: string,
  settings: CookieSettings
) =>
  saveCookie(
    sessionCookie(settings.prefix, property),
    `GS2.${cookieDepth(settings)}.${bodyOf(session)}`,
    settings
  );

/** The part of the session cookie that a decorated link carries. */
export const linkedSession = bodyOf;
export const parseLinkedSession = (body: string) =>
  parseSession(`${body.startsWith("s") ? "GS2" : "GS1"}.1.${body}`)?.session;
