import { cookieEntries } from "@ownside/core/cookies";

import { queueName } from "./click-queue.js";
import { attentionNames } from "./feed-badge.js";
import { visitedName } from "./feed-products.js";
import { historyName } from "./history.js";
import { pageviewName } from "./page.js";
import { createBrowserStorage, createCookies } from "./providers.js";
import { hideName } from "./push.js";

/** The cookie of an older notification feed, which ends with the ID of the website. */
const olderPrefix = "wisp-https";
export const debugName = "wisepops_debug";
const stateNames = [
  historyName,
  "wisepops_noshow",
  "wisepops_props",
  "wisepops_session",
  "wisepops_visitor",
  "wisepops_visits",
];

/** Remove everything that Wisepops ever stored for this visitor. */
export const forgetVisitor = (siteId: string) => {
  const retention = { sessionOnly: false };
  const cookies = createCookies(retention);
  const browser = createBrowserStorage(retention);
  const older = cookieEntries()
    .filter(([key]) => key.startsWith(olderPrefix))
    .map(([key]) => decodeURIComponent(key));
  for (const name of [...stateNames, `wisepops-${siteId}-visitor`, ...older]) {
    cookies.remove(name);
  }
  for (const name of [
    ...stateNames,
    ...Object.values(attentionNames),
    debugName,
    hideName,
    pageviewName,
    queueName(siteId),
    visitedName,
  ]) {
    try {
      browser.remove(name);
    } catch {
      // Blocked storage holds nothing to remove.
    }
  }
};
