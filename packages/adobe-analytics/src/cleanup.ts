import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

/** Names of the cookies that hold an ID, a visit or a click. */
const cookies =
  /^(?:AMCVS?_.+|aam_(?:did|uuid)|s_(?:cc|ecid|fid|sq|vi(?:_.+)?))$/u;
const reactor = "com.adobe.reactor.";
/** Requests that wait for a connection. */
const queue = "AppMeasurement.requests-";
const kept = `${reactor}debug`;

const decoded = (name: string) => {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};
const removeCookies = (named: ReadonlySet<string>, hostname: string) => {
  const places = [
    "",
    ...cookieDomains(hostname, 1).map((domain) => `; domain=${domain}`),
  ];
  for (const [raw] of cookieEntries()) {
    const name = decoded(raw);
    if (cookies.test(name) || named.has(name)) {
      for (const place of places) {
        writeCookie(raw, "", `path=/; max-age=0${place}`);
      }
    }
  }
};
const clearArea = (area: Storage, named: ReadonlySet<string>) => {
  for (const name of Object.keys(area)) {
    const own =
      cookies.test(name) ||
      named.has(name) ||
      name.startsWith(queue) ||
      (name.startsWith(reactor) && name !== kept);
    if (own) {
      area.removeItem(name);
    }
  }
};

/**
 * Remove what identifies the visitor or describes earlier visits. Adobe's own opt-in
 * record and the debug switch stay, because they are choices.
 */
export const forgetVisitor = (host: Window, named: ReadonlySet<string>) => {
  removeCookies(named, host.location.hostname);
  for (const area of ["localStorage", "sessionStorage"] as const) {
    try {
      clearArea(host[area], named);
    } catch {
      // Blocked storage holds nothing to remove.
    }
  }
};
