import { readPair } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import { hashText } from "./hash.js";

const second = 1000;
const year = 365 * 24 * 60 * 60;
const day = 24 * 60 * 60;
const activityLifetime = 30 * 60 * second;

/** Values that sites pass by mistake when they have no user. */
export const placeholderUsers = new Set([
  "",
  "0",
  "1",
  "-1",
  "true",
  "false",
  "n/a",
  "nan",
  "undefined",
  "null",
  "nil",
  "the_id_that_you_use_in_your_app_for_this_user",
]);

export interface Identity {
  /** A hash of the user ID that the page supplied. */
  appKeyHash: string;
  /** Seconds since 1970. */
  expires: number;
  pageCount?: number | undefined;
  sessionId: string;
  sessionStart?: number | undefined;
  userId: string;
  /** A session ID that an integration supplied, its state, and since when it applies. */
  sessionUid?: string | undefined;
  sessionUidState?: number | undefined;
  sessionUidSince?: number | undefined;
  discardedSessionUid?: string | undefined;
}

const now = () => Math.floor(Date.now() / second);
const nextYear = () => now() + year;
const numeric = (text: string | undefined) => {
  const digits = /^\s*-?\d+/u.exec(text ?? "")?.[0];
  return digits === undefined ? undefined : Number(digits);
};
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const expiresAt = (milliseconds: number) =>
  new Date(milliseconds).toUTCString();
const placeholderHashes = new Set([...placeholderUsers].map(hashText));

const validExpiry = (text: string | undefined) => {
  const value = numeric(text);
  const latest = nextYear() + day;
  if (value === undefined) {
    return latest;
  }
  return value <= now() ? undefined : Math.min(value, latest);
};

const knownHash = (text: string) => {
  const hash = decode(text);
  return placeholderUsers.has(hash) || placeholderHashes.has(hash) ? "" : hash;
};

const parseSessionUid = (
  uid: string,
  status: string,
  discarded: string
): Partial<Identity> => {
  const [state, since] = status.split(":");
  const sessionUidState = numeric(state);
  const active = sessionUidState !== undefined && sessionUidState !== 3;
  return uid && !active
    ? { discardedSessionUid: decode(uid), sessionUidState: 3 }
    : {
        discardedSessionUid: decode(discarded) || undefined,
        sessionUid: decode(uid) || undefined,
        sessionUidSince: numeric(since),
        sessionUidState,
      };
};

/** Split `#org#user:session:start::pages#appKeyHash#sessionUid#state#/expiry`. */
const splitIdentity = (text: string) => {
  const slash = text.indexOf("/");
  const end = slash === -1 ? text.length : slash;
  return {
    expires: validExpiry(slash === -1 ? undefined : text.slice(slash + 1)),
    parts: text.slice(0, end).split("#"),
  };
};

export const parseIdentity = (
  text: string | undefined,
  organization: string
): Identity | undefined => {
  const { expires, parts } = splitIdentity(text ?? "");
  const [, owner, ids = "", app = "", uid = "", status = "", discarded = ""] =
    parts;
  if (owner !== organization || !expires) {
    return undefined;
  }
  const [userId = "", sessionId = "", start, , pages] = ids.split(":");
  return {
    appKeyHash: knownHash(app),
    expires,
    pageCount: numeric(pages),
    sessionId,
    sessionStart: numeric(start),
    userId,
    ...parseSessionUid(uid, status, discarded),
  };
};

export const formatIdentity = (identity: Identity, organization: string) => {
  const { discardedSessionUid, sessionUidSince, sessionUidState } = identity;
  const status =
    sessionUidState === 2 && sessionUidSince !== undefined
      ? `2:${sessionUidSince}`
      : String(sessionUidState ?? "");
  return [
    "",
    organization,
    [
      identity.userId,
      identity.sessionId,
      identity.sessionStart ?? "",
      "",
      identity.pageCount ?? "",
    ].join(":"),
    encodeURIComponent(identity.appKeyHash),
    encodeURIComponent(identity.sessionUid ?? ""),
    status,
    ...(discardedSessionUid ? [encodeURIComponent(discardedSessionUid)] : []),
    `/${identity.expires}`,
  ].join("#");
};

/** The three values that connect the pages of a visitor. */
export class IdentityStore {
  #identity: Identity;
  #lastActivity: number | undefined;
  #consent: boolean;
  /** The user ID as the page supplied it. Only its hash is stored. */
  appId = "";

  readonly cookies: Cookies;
  readonly organization: string;

  constructor(cookies: Cookies, organization: string) {
    this.cookies = cookies;
    this.organization = organization;
    const saved = readPair("fs_uid", "_fs_uid");
    const candidates = [saved.cookie, saved.stored]
      .map((text) => parseIdentity(text, organization))
      .filter((found) => found !== undefined)
      .toSorted((left, right) => right.expires - left.expires);
    this.#identity = candidates[0] ?? {
      appKeyHash: "",
      expires: nextYear(),
      sessionId: "",
      userId: "",
    };
    const activity = readPair("fs_lua", "_fs_lua");
    const times = [activity.cookie, activity.stored].map((text) =>
      numeric(text?.split(".")[1])
    );
    this.#lastActivity = Math.max(...times.map((time) => time ?? 0));
    this.#lastActivity ||= undefined;
    const consent = readPair("fs_cid", "_fs_cid");
    this.#consent = (consent.cookie ?? consent.stored)?.split(".")[1] === "1";
  }

  get current(): Readonly<Identity> {
    return this.#identity;
  }

  get lastActivity() {
    return this.#lastActivity;
  }

  set lastActivity(time: number | undefined) {
    this.#lastActivity = time;
    this.cookies.write(
      "fs_lua",
      "_fs_lua",
      `1.${time}`,
      expiresAt(Date.now() + activityLifetime)
    );
  }

  get consent() {
    return this.#consent;
  }

  set consent(granted: boolean) {
    this.#consent = granted;
    if (granted) {
      this.cookies.write(
        "fs_cid",
        "_fs_cid",
        "1.1",
        expiresAt(nextYear() * second)
      );
    } else {
      this.cookies.clear("fs_cid", "_fs_cid");
    }
  }

  update(change: Partial<Identity>) {
    this.#identity = { ...this.#identity, ...change };
    // A new expiry makes the browser store the cookie again.
    this.#identity.expires += 1;
    this.cookies.write(
      "fs_uid",
      "_fs_uid",
      formatIdentity(this.#identity, this.organization),
      expiresAt(this.#identity.expires * second)
    );
  }

  setAppId(appId: string) {
    this.appId = appId;
    this.update({ appKeyHash: hashText(appId) });
  }

  forgetAppId() {
    if (this.#identity.appKeyHash) {
      this.appId = "";
      this.update({ appKeyHash: "" });
    }
  }

  /** Forget the visitor, for example because another user signed in. */
  clear() {
    this.lastActivity = undefined;
    this.appId = "";
    this.update({
      appKeyHash: "",
      discardedSessionUid: undefined,
      expires: nextYear(),
      pageCount: undefined,
      sessionId: "",
      sessionStart: undefined,
      sessionUid: undefined,
      sessionUidSince: undefined,
      sessionUidState: undefined,
      userId: "",
    });
  }
}
