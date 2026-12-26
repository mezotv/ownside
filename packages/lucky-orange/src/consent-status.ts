import { writeStorage } from "@ownside/core/storage";
import { fieldsOf } from "@ownside/core/values";

import { followShopifyConsent } from "./integrations/shopify.js";
import type { Settings } from "./settings.js";
import { names } from "./store.js";
import type { Cookies } from "./store.js";

const isRefused = (cookies: Cookies) =>
  Boolean(cookies.read(names.optOut)) || navigator.doNotTrack === "1";

/** Whether the visit may start before anybody calls setConsentStatus. */
export const allowsTracking = (settings: Settings, cookies: Cookies) =>
  !settings.has("site.privacy.requireConsent") &&
  !isRefused(cookies) &&
  !settings
    .list("integrations")
    .some((item) => fieldsOf(item.settings).hasPrivacyEndpoint);

/** Another service, such as the store of the page, can hold the consent. */
export const followConsent = (
  signal: AbortSignal,
  settings: Settings,
  cookies: Cookies,
  decide: (consented: boolean) => void
) => {
  const integrations = settings.list("integrations");
  if (integrations.length === 0) {
    return;
  }
  document.addEventListener(
    "startTracking",
    () => {
      if (!isRefused(cookies)) {
        decide(true);
      }
    },
    { signal }
  );
  const asksShopify = integrations.some(
    ({ integrationId, settings: about }) =>
      integrationId === "shopify" && fieldsOf(about).hasPrivacyEndpoint
  );
  if (asksShopify) {
    followShopifyConsent(signal, (consented) => {
      if (consented) {
        document.dispatchEvent(new Event("startTracking"));
      } else {
        decide(false);
      }
    });
  }
};

/** Remove everything that recognizes the visitor. */
export const forgetVisitor = (cookies: Cookies) => {
  for (const name of [names.uid, names.visits]) {
    cookies.remove(name);
    cookies.removeHostOnly(name);
  }
  writeStorage("localStorage", names.visitor, null);
  writeStorage("localStorage", names.session, null);
  writeStorage("sessionStorage", names.tab, null);
  writeStorage("sessionStorage", names.history, null);
};
