import { writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

export const day = 86_400;
const digestLength = 32;

const rawCookie = (name: string) =>
  document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${name}=`))
    // Like the original, drop the padding of Base64 values.
    ?.split("=")[1];

/** The widest domain on which this page can set a cookie. */
const cookieDomain = () => {
  const { hostname } = location;
  const labels = hostname.split(".");
  for (let count = 2; count <= Math.min(labels.length, 4); count += 1) {
    const domain = labels.slice(-count).join(".");
    writeCookie("__test__", "1", `domain=.${domain}; path=/; max-age=10`);
    if (document.cookie.includes("__test__=1")) {
      writeCookie("__test__", "", `domain=.${domain}; path=/; max-age=0`);
      return domain;
    }
  }
  return hostname;
};

interface Saved {
  /** Lifetime in seconds. */
  age: number;
  /** Keep a copy in local storage. */
  copy?: boolean;
  /** Encode the value and put the account key after this many characters. */
  split?: number;
}
const written = [
  "bfxf",
  "beid",
  "bec",
  "bgeo",
  "bignorerepeats",
  "bli",
  "bloaded",
  "bref",
  "bsessionID",
  "bsha",
  "btd",
  "buid",
  "butk",
].map((name) => `_reb2${name}`);

export const read = (name: string) =>
  readStorage("localStorage", name) || rawCookie(name) || undefined;

/** RB2B's cookies, and local storage as a second place for some of them. */
export const createStore = (accountKey: string) => {
  const domain = cookieDomain();
  return {
    clear() {
      for (const name of written) {
        writeCookie(name, "", `max-age=0; path=/; domain=${domain}`);
        writeStorage("localStorage", name, null);
      }
    },
    read,
    /** Read a value that was saved with `split`. */
    readEncoded(name: string) {
      const value = read(name);
      if (!value || value.length < digestLength) {
        return value;
      }
      try {
        return atob(value.replace(accountKey, ""));
      } catch {
        // Another script may have written this value.
      }
    },
    save(name: string, value: string, { age, copy, split = 0 }: Saved) {
      let text = value;
      if (split > 0) {
        try {
          const encoded = btoa(value);
          text = encoded.slice(0, split) + accountKey + encoded.slice(split);
        } catch {
          return;
        }
      }
      writeCookie(
        name,
        text,
        `max-age=${age}; secure; samesite=strict; path=/; domain=${domain}`
      );
      if (copy) {
        writeStorage("localStorage", name, text);
      }
    },
  };
};
/** Delete what an earlier visit left. A page without leftovers is not touched. */
export const forgetStored = (accountKey: string) => {
  if (written.some((name) => read(name) !== undefined)) {
    createStore(accountKey).clear();
  }
};
export type Store = ReturnType<typeof createStore>;
