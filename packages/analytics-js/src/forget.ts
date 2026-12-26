import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

import type { ClientOptions } from "./client.js";
import { referrerKey } from "./enrichment.js";
import type { IdentityKeys, IdentityOptions } from "./identity.js";
import { cookieName } from "./stores.js";
import type { CookieOptions } from "./stores.js";

const namesOf = (keys: IdentityKeys, options: IdentityOptions = {}) => [
  keys.id,
  keys.traits,
  keys.anonymous,
  keys.legacy?.pair,
  keys.legacy?.user,
  options.cookie?.key,
  options.localStorage?.key,
];

/**
 * Delete a cookie wherever this page can. A cookie without a domain and one with
 * a domain are different cookies, and a server can have set either of them.
 */
export const forgetCookie = (name: string, options: CookieOptions = {}) => {
  const domains = new Set([
    undefined,
    options.domain,
    ...cookieDomains(location.hostname, 1),
  ]);
  const paths = new Set(["/", options.path ?? "/"]);
  const isSecure = options.secure || location.protocol === "https:";
  for (const domain of domains) {
    for (const path of paths) {
      const attributes = [
        `path=${path}`,
        `expires=${new Date(0).toUTCString()}`,
        domain && `domain=${domain}`,
        isSecure && "secure",
        `samesite=${options.sameSite ?? "Lax"}`,
      ];
      writeCookie(name, "", attributes.filter(Boolean).join("; "));
    }
  }
};

const decoded = (name: string) => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Delete values from local storage and from every cookie with their names. */
export const forgetValues = (
  names: Iterable<string>,
  cookie?: ClientOptions["cookie"]
) => {
  const wanted = new Set(names);
  try {
    for (const name of wanted) {
      localStorage.removeItem(name);
    }
  } catch {
    // The browser can deny storage.
  }
  const found = new Set(
    cookieEntries()
      .map(([name]) => name)
      .filter((name) => wanted.has(name) || wanted.has(decoded(name)))
  );
  // A cookie for another path is not visible here.
  for (const name of cookie?.path ? wanted : []) {
    found.add(cookieName(name));
    // Another writer can have used the name as it is, which only works without these.
    if (!/[;=]/u.test(name)) {
      found.add(name);
    }
  }
  for (const name of found) {
    forgetCookie(name, cookie);
  }
};

/**
 * Delete the visitor, the group and the remembered advertisement. This needs no
 * client, so it also works before the account settings arrive.
 */
export const forgetIdentity = (
  keys: { group: IdentityKeys; user: IdentityKeys },
  { cookie, group, user }: Pick<ClientOptions, "cookie" | "group" | "user">,
  others: readonly string[] = []
) => {
  const names = [
    ...namesOf(keys.user, user),
    ...namesOf(keys.group, group),
    referrerKey,
    ...others,
  ];
  forgetValues(new Set(names.filter((name) => name !== undefined)), cookie);
};
