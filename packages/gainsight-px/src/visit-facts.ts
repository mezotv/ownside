import type { Fields } from "@ownside/core/values";

import { addressOf } from "./addresses.js";
import type { EngagementHost } from "./engagement.js";
import { decoded } from "./text.js";
import { withCacheKey } from "./transport.js";

/** What PX says about the visitor and the page when people act in a part of PX. */
export const visitFacts = (host: EngagementHost): Fields => {
  const { host: name, scheme, ...page } = addressOf(window.location);
  const address = scheme + name + page.path + page.query + page.hash;
  return {
    ...withCacheKey(host.visitor.facts),
    ...Object.fromEntries([
      ["gcx", JSON.stringify(host.globalContext.value)],
      ...Object.entries(host.webContext()),
      ["u", decoded(address)],
      ["rf", document.referrer],
    ]),
  };
};
