import { cookieEntries, writeCookie } from "@ownside/core/cookies";

const deleted = "0";

/** Read a cookie up to its first equals sign, as the tag has always stored them. */
export const cookieText = (name: string) =>
  cookieEntries()
    .find(([key]) => key === name)?.[1]
    .split("=")[0];

/** A cookie that holds "0" was marked for deletion and counts as absent. */
export const hasCookie = (name: string) => {
  const value = cookieText(name);
  return value !== undefined && value !== deleted;
};

export const putCookie = (
  name: string,
  value: string,
  expires: number | string
) =>
  writeCookie(
    name,
    value,
    `expires=${new Date(expires).toUTCString()}; SameSite=Strict; Secure`
  );

export const dropCookie = (name: string) => putCookie(name, deleted, 1);

/** Every path that a cookie visible on this page can have. */
export const pathScopes = (path: string) => {
  const scopes = new Set(["/"]);
  for (let index = path.indexOf("/", 1); index > 0;) {
    scopes.add(path.slice(0, index)).add(path.slice(0, index + 1));
    index = path.indexOf("/", index + 1);
  }
  return scopes.add(path);
};
