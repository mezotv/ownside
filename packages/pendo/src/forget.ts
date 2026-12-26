import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

import { databaseOf } from "./guide-cache.js";
import { clearTab, historyName, removeStored } from "./store.js";

const past = "path=/;expires=Thu, 01 Jan 1970 00:00:00 GMT";
const stored = /^_pendo_/u;

/** Remove what this page and earlier ones stored for the visitor. */
export const forgetVisitor = (apiKey: string | undefined) => {
  removeStored("localStorage", (name) => stored.test(name));
  clearTab();
  removeStored("sessionStorage", (name) => name === historyName);
  for (const [name] of cookieEntries()) {
    if (stored.test(name)) {
      writeCookie(name, "", past);
      for (const domain of cookieDomains(location.hostname)) {
        writeCookie(name, "", `${past};domain=${domain}`);
      }
    }
  }
  if (apiKey) {
    try {
      indexedDB.deleteDatabase(databaseOf(apiKey));
    } catch {
      // The browser can deny access to databases.
    }
  }
};
