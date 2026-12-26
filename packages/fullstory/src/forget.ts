import { cookieDomains } from "@ownside/core/cookies";
import { writeStorage } from "@ownside/core/storage";

import { Cookies } from "./cookies.js";
import { passedKey } from "./dwell.js";
import { tabKey } from "./page-facts.js";
import { removePages } from "./page-store.js";
import { earlyKeys } from "./saved-bundles.js";

const ignoreProblems = () => {
  // Clearing reports nothing.
};

/** Remove everything that recognizes the visitor or was recorded and not sent. */
export const forgetVisitor = () => {
  const cookies = new Cookies(ignoreProblems);
  // The service chose the domain of the cookies, so try each one that is possible here.
  for (const domain of ["", ...cookieDomains(location.hostname)]) {
    cookies.setDomain(domain);
    for (const name of ["fs_uid", "fs_lua", "fs_cid"]) {
      cookies.clear(name, `_${name}`);
    }
    cookies.clear(passedKey);
  }
  removePages();
  for (const key of earlyKeys) {
    writeStorage("localStorage", key, null);
  }
  writeStorage("sessionStorage", tabKey, null);
};
