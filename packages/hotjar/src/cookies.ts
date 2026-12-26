import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

const year = 365 * 24 * 60 * 60;
export const attributes = "path=/; SameSite=None; Secure";

const write = (name: string, value: string, seconds: number, domain = "") => {
  const expires = seconds
    ? `; expires=${new Date(Date.now() + seconds * 1000).toUTCString()}`
    : "";
  writeCookie(
    name,
    value,
    `${attributes}${domain ? `; domain=${domain}` : ""}${expires}`
  );
};

export const readRaw = (name: string) =>
  cookieEntries().find(([key]) => key === name)?.[1];

/** Find the shortest parent domain that accepts a cookie. */
export const siteDomain = (hostname: string) => {
  const labels = hostname.split(".");
  for (let count = 2; count <= labels.length; count += 1) {
    const domain = `.${labels.slice(-count).join(".")}`;
    write("_hjTLDTest", domain, 0, domain);
    if (readRaw("_hjTLDTest") !== undefined) {
      write("_hjTLDTest", "", -1, domain);
      return domain;
    }
  }
  return hostname;
};

export const cookiesWork = () => {
  if (!navigator.cookieEnabled) {
    return false;
  }
  if (cookieEntries().length > 0) {
    return true;
  }
  write("_hjCookieTest", "1", 0);
  const works = readRaw("_hjCookieTest") === "1";
  write("_hjCookieTest", "", -1);
  return works;
};

export interface CookieOptions {
  domain?: string | undefined;
  /** Zero keeps the cookie until the browser closes. */
  seconds?: number;
}
export const createCookie = (
  name: string,
  { domain, seconds = year }: CookieOptions = {}
) => {
  const set = (value: string) => write(name, value, seconds, domain);
  return {
    clear: () => write(name, "", -1, domain),
    get: () => readRaw(name),
    /** Write the same value again so that it expires later. */
    refresh() {
      const value = readRaw(name);
      if (value) {
        set(value);
      }
    },
    set,
  };
};
export type Cookie = ReturnType<typeof createCookie>;

const split = (raw: string | null | undefined) => {
  if (!raw) {
    return [];
  }
  try {
    return decodeURIComponent(raw).split(",");
  } catch {
    return [];
  }
};

/** A list of IDs in a cookie with a copy in local storage. Either copy can restore the other. */
export const createIdList = (name: string, domain?: string) => {
  const cookie = createCookie(name, { domain });
  const save = (ids: ReadonlySet<string>) => {
    const text = [...ids].join(",");
    // Hotjar leaves commas unescaped in the cookie and escapes them in storage.
    cookie.set(text);
    writeStorage("localStorage", name, encodeURIComponent(text));
  };
  const read = () => {
    const ids = new Set([
      ...split(cookie.get()),
      ...split(readStorage("localStorage", name)),
    ]);
    if (ids.size > 0) {
      save(ids);
    }
    return ids;
  };
  return {
    add: (id: string) => save(new Set([...read(), id])),
    has: (id: string) => read().has(id),
    remove(id: string) {
      const ids = read();
      ids.delete(id);
      save(ids);
    },
  };
};
export type IdList = ReturnType<typeof createIdList>;
