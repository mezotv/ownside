import { parseFields } from "@ownside/analytics-js/values";

export const minute = 60_000;
export const day = 1440 * minute;

const prefix = "gist.";
/** Set to false in a preview, which must not change what the browser keeps. */
const persistingKey = "gist.web.isPersistingSession";
const queueMargin = 61 * minute;

/** Stored queues last an hour. A later end comes from an old version. */
const isQueue = (key: string) => {
  if (key.startsWith("gist.web.message.broadcasts")) {
    return !/(?:shouldShow|numberOfTimesShown)$/u.test(key);
  }
  return (
    key.startsWith("gist.web.message.user") &&
    !/(?:seen|state|snoozed)$/u.test(key)
  );
};

/** Keep everything in this tab from here on. */
export const leaveBrowser = () => {
  try {
    sessionStorage.setItem(persistingKey, "false");
  } catch {
    // The browser can deny storage.
  }
};
export const returnToBrowser = () => {
  try {
    sessionStorage.removeItem(persistingKey);
  } catch {
    // The browser can deny storage.
  }
};
/** Whether this tab stores values for later visits. */
export const usesBrowser = () => {
  const choice = sessionStorage.getItem(persistingKey);
  if (choice === null) {
    sessionStorage.setItem(persistingKey, "true");
  }
  return choice === null || choice === "true";
};
const currentArea = () => (usesBrowser() ? localStorage : sessionStorage);

const remove = (key: string | null) => {
  try {
    if (key) {
      currentArea().removeItem(key);
    }
  } catch {
    // The browser can deny storage.
  }
};

/** Read a value and drop it when its time is over. */
const read = <Item>(key: string | null): Item | null => {
  if (!key) {
    return null;
  }
  try {
    const entry = parseFields(currentArea().getItem(key));
    if (!entry) {
      return null;
    }
    const { expiry, value } = entry;
    if (expiry && key.startsWith(prefix)) {
      const end = new Date(String(expiry)).getTime();
      const latest = isQueue(key) ? Date.now() + queueMargin : Infinity;
      if (end > latest || Date.now() > end) {
        remove(key);
        return null;
      }
    }
    // SAFETY: Only this package writes these keys, with the type it reads.
    return (value ?? null) as Item | null;
  } catch {
    return null;
  }
};

/** Write a value. Without a lifetime it stays for a year. */
const write = <Item>(key: string | null, value: Item, lifetime?: number) => {
  if (!key) {
    return;
  }
  const expiry = new Date();
  if (lifetime === undefined) {
    expiry.setDate(expiry.getDate() + 365);
  } else {
    expiry.setTime(expiry.getTime() + lifetime);
  }
  try {
    currentArea().setItem(key, JSON.stringify({ expiry, value }));
  } catch {
    // Storage can be denied or full. The message still works on this page.
  }
};

/** Keep a value for longer. The result tells whether there was one. */
const extend = (key: string | null, lifetime: number) => {
  const value = read(key);
  if (value === null) {
    return false;
  }
  write(key, value, lifetime);
  return true;
};

/** Drop every value whose time is over. */
const sweep = () => {
  try {
    for (const key of Object.keys(currentArea())) {
      if (key.startsWith(prefix)) {
        read(key);
      }
    }
  } catch {
    // The browser can deny storage.
  }
};

/** Delete a value without a note about where this tab stores values. */
const removeAnywhere = (key: string | null) => {
  try {
    if (key) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  } catch {
    // The browser can deny storage.
  }
};

/**
 * Values with an end date, in local storage or only in this tab. Work that ends
 * after the client, such as a late reply, stores nothing.
 */
export const messageStorage = (signal: AbortSignal) => ({
  extend: (key: string | null, lifetime: number) =>
    !signal.aborted && extend(key, lifetime),
  read: <Item>(key: string | null) => (signal.aborted ? null : read<Item>(key)),
  remove: (key: string | null) =>
    signal.aborted ? removeAnywhere(key) : remove(key),
  sweep,
  write<Item>(key: string | null, value: Item, lifetime?: number) {
    if (!signal.aborted) {
      write(key, value, lifetime);
    }
  },
});

/** Delete everything that in-app messages keep in this browser. */
export const forgetMessages = () => {
  try {
    for (const area of [localStorage, sessionStorage]) {
      for (const key of Object.keys(area)) {
        if (key.startsWith(prefix)) {
          area.removeItem(key);
        }
      }
    }
  } catch {
    // The browser can deny storage.
  }
};
