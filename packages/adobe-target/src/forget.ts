import { writeStorage } from "@ownside/core/storage";

import { allCookies, findApexDomain, removeCookie } from "./jar.js";
import { forgetPushSettings } from "./push-settings.js";

/** The `mbox` cookies hold the same visitor for pages that still run at.js. */
const identifying =
  /^(?:kndctr_.+_(?:identity|cluster|advertising)|AMCV_.+|mbox|mboxEdgeCluster)$/u;
const prefix = "com.adobe.alloy.";
/** The visitor's choice and the debug switch say nothing about the visitor. */
const harmless = /\.consentHashes\.|\.debug$/u;

/** Delete what identifies the visitor. The cookie with the visitor's choice stays. */
export const forgetVisitor = () => {
  const names = [...allCookies().keys()].filter((name) =>
    identifying.test(name)
  );
  if (names.length > 0) {
    const domain = findApexDomain();
    for (const name of names) {
      removeCookie(name);
      removeCookie(name, domain);
    }
  }
  for (const area of ["localStorage", "sessionStorage"] as const) {
    try {
      for (const key of Object.keys(globalThis[area])) {
        if (key.startsWith(prefix) && !harmless.test(key)) {
          writeStorage(area, key, null);
        }
      }
    } catch {
      // The browser can deny access to storage.
    }
  }
  void forgetPushSettings();
};
