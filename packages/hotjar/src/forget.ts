import { writeStorage } from "@ownside/core/storage";

import { createCookie, siteDomain } from "./cookies.js";
import { names } from "./names.js";

/** Remove everything that recognizes or describes the visitor. */
export const forgetVisitor = (siteId: number) => {
  const domain = siteDomain(location.hostname);
  const lists = [names.closed, names.done, names.minimized];
  for (const name of [
    ...lists,
    names.cached,
    names.hash,
    names.session(siteId),
    names.visitor(siteId),
  ]) {
    createCookie(name, { domain }).clear();
    createCookie(name).clear();
  }
  for (const name of [...lists, names.attributes]) {
    writeStorage("localStorage", name, null);
  }
  for (const name of [names.test, names.testProgress, names.viewport]) {
    writeStorage("sessionStorage", name, null);
  }
};
