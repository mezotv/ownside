import { readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

/** One day in seconds, the unit of cookie lifetimes. */
export const day = 86_400;

const writePageCookie = (name: string, value: string, maxAge: number) => {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  writeCookie(
    name,
    encodeURIComponent(value),
    `path=/; max-age=${maxAge}; SameSite=Lax${secure}`
  );
};

/** Values are kept both in a cookie and in local storage, so either copy can restore them. */
export const remember = (name: string, value: string, maxAge: number) => {
  writeStorage("localStorage", name, value);
  writePageCookie(name, value, maxAge);
};

export const forget = (name: string) => {
  writeStorage("localStorage", name, null);
  writePageCookie(name, "", 0);
};

/** Read a value, preferring the copy that the caller names. */
export const recall = (name: string, preferred: "cookie" | "storage") => {
  const stored = readStorage("localStorage", name);
  const cookie = readCookie(name);
  return preferred === "cookie" ? cookie || stored : stored || cookie;
};

export const createId = (prefix: string) =>
  prefix +
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
