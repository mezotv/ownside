import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

const key = "MatomoAbTesting";
const olderKey = "PiwikAbTesting";
const months = 13;

/** Remembers which variation a visitor sees. */
export interface Assignments {
  get: (kind: string, experiment: string) => string | undefined;
  set: (kind: string, experiment: string, value: string) => void;
}

const expiry = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + months, now.getDate());
};

const hasStorage = () => {
  const name = String(new Date());
  try {
    localStorage.setItem(name, name);
    localStorage.removeItem(name);
    return true;
  } catch {
    // The browser blocks storage.
    return false;
  }
};

/** Read what older versions stored, and forget what is too old. */
const inStorage = (): Assignments => {
  const older = localStorage.getItem(olderKey);
  if (older && older !== "{}") {
    localStorage.removeItem(olderKey);
  }
  const text =
    older && older !== "{}" ? older : (localStorage.getItem(key) ?? "{}");
  const entries = new Map<string, { expire: number; value: string }>();
  for (const [name, entry] of Object.entries(parseFields(text) ?? {})) {
    const fields = fieldsOf(entry);
    const value = isText(entry) ? entry : textOf(fields.value);
    const expire = isText(entry)
      ? expiry().getTime()
      : (numberOf(fields.expire) ?? 0);
    if (value !== undefined && expire > Date.now()) {
      entries.set(name, { expire, value });
    }
  }
  const save = () => {
    const stored = Array.from(entries, ([name, { expire, value }]) => [
      name,
      Object.fromEntries([
        ["value", value],
        ["expire", expire],
      ]),
    ]);
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(stored)));
  };
  if (entries.size > 0) {
    save();
  } else {
    localStorage.removeItem(key);
  }
  return {
    get: (kind, experiment) => entries.get(`${kind}:${experiment}`)?.value,
    set(kind, experiment, value) {
      entries.set(`${kind}:${experiment}`, {
        expire: expiry().getTime(),
        value,
      });
      save();
    },
  };
};

const inCookies = (): Assignments => ({
  get(kind, experiment) {
    const start = `${key}:${kind}:${experiment}=`;
    const found = document.cookie
      .split(";")
      .map((entry) => entry.trimStart())
      .find((entry) => entry.startsWith(start));
    return found && decodeURIComponent(found.slice(start.length));
  },
  set(kind, experiment, value) {
    // oxlint-disable-next-line unicorn/no-document-cookie -- Matomo writes cookies without the Cookie Store API.
    document.cookie = `${key}:${kind}:${experiment}=${encodeURIComponent(value)};expires=${expiry().toUTCString()};path=/;SameSite=Lax`;
  },
});

export const readAssignments = () => (hasStorage() ? inStorage() : inCookies());

/** Delete the variations of this visitor, wherever they are stored. */
export const forgetAssignments = () => {
  try {
    localStorage.removeItem(key);
  } catch {
    // The browser blocks storage.
  }
  for (const [name] of cookieEntries()) {
    if (name.startsWith(`${key}:`)) {
      writeCookie(name, "", `expires=${new Date(0).toUTCString()}; path=/`);
    }
  }
};

/** Without consent, nothing is stored. */
export const noAssignments: Assignments = {
  get: () => {
    // Nothing is known about the visitor.
  },
  set: () => {
    // The visitor did not agree.
  },
};

export const isItpBrowser = () =>
  navigator.vendor.includes("Apple") &&
  !/CriOS|FxiOS/u.test(navigator.userAgent);

/** Safari deletes storage early, so Matomo renews it on every page. */
export const renewAssignments = () => {
  if (isItpBrowser() && hasStorage()) {
    inStorage();
  }
};
