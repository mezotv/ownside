import { isCallable } from "@ownside/core/callable";

import { createConsentFramework } from "./consent-framework.js";
import { createOptIn } from "./opt-in.js";
import { ensureGlobal } from "./page.js";
import type { Page } from "./page.js";
import { createFrameVisitor, serveFrames } from "./visitor-frames.js";
import { readIdCookie, widestDomain, writeIdCookie } from "./visitor-store.js";
import type { Visitor, VisitorConfig } from "./visitor-types.js";
import { createVisitor } from "./visitor.js";

const optInCookie = "adobeujs-optin";
const storageLifetime = 34_190_000;
const switches = [
  "disableIdSyncs",
  "disableThirdPartyCalls",
  "disableThirdPartyCookies",
  "discardTrackingServerECID",
  "doesOptInApply",
  "idSyncAttachIframeOnWindowLoad",
  "idSyncDisable3rdPartySyncing",
  "idSyncDisableSyncs",
  "idSyncSSLUseAkamai",
  "isCoopSafe",
  "isIabContext",
  "isOptInStorageEnabled",
  "loadSSL",
  "overwriteCrossDomainMCIDAndAID",
  "secureCookie",
  "useLocalStorage",
] as const;

/** Tags stores switches as text, and some of them as functions. */
const normalize = (given: VisitorConfig): VisitorConfig => {
  const config = { ...given };
  for (const name of switches) {
    const value = config[name];
    const result = isCallable(value) ? value() : value;
    if (result !== undefined) {
      Object.assign(config, { [name]: String(result) === "true" });
    }
  }
  return config;
};
const flag = (value: boolean | (() => boolean) | undefined) =>
  isCallable(value) ? value() : value;

/** Connect `adobe.optIn`, unless the page has one already. */
export const ensureOptIn = (page: Page, given: VisitorConfig = {}) => {
  const { host, undo } = page;
  const config = normalize(given);
  const adobe = ensureGlobal(page, host, "adobe", {});
  if (adobe.optIn) {
    return adobe.optIn;
  }
  const configured =
    config.optInCookieDomain || config.cookieDomain || widestDomain();
  const domain = configured === location.hostname ? "" : configured;
  const optIn = createOptIn({
    doesOptInApply: flag(config.doesOptInApply),
    isIabContext: flag(config.isIabContext),
    preOptInApprovals: config.preOptInApprovals,
    previousPermissions: config.previousPermissions,
    remembersChoices: config.isOptInStorageEnabled,
    storage: {
      read: () => readIdCookie(optInCookie),
      write: (text) => {
        const lifetime = config.optInStorageExpiry || storageLifetime;
        writeIdCookie(optInCookie, text, {
          domain,
          expires: new Date(Date.now() + lifetime * 1000),
          sameSite: config.sameSiteCookie,
          secure: config.secureCookie,
        });
      },
    },
  });
  adobe.optIn = optIn;
  if (optIn.isIabContext && optIn.doesOptInApply) {
    optIn.registerPlugin(createConsentFramework(page));
  }
  undo(() => {
    if (adobe.optIn === optIn) {
      delete adobe.optIn;
    }
  });
  return optIn;
};

const embedded = (host: Window) => {
  try {
    return host.self !== host.parent;
  } catch {
    return true;
  }
};
const storesCookies = () => {
  const probe = "TEST_AMCV_COOKIE";
  const worked = writeIdCookie(probe, "T", {});
  if (worked) {
    writeIdCookie(probe, "", { expires: new Date(1000) });
  }
  return worked;
};

/** Return the ID service of an organization, as `Visitor.getInstance()`. */
export const visitorFor = (
  page: Page,
  organizationId: string,
  given: VisitorConfig = {}
): Visitor => {
  if (!organizationId) {
    throw new Error("Visitor requires Adobe Marketing Cloud Org ID.");
  }
  const organization = organizationId.includes("@")
    ? organizationId
    : `${organizationId}@AdobeOrg`;
  const { host } = page;
  // SAFETY: The class name marks members that are ID services.
  const existing = (host.s_c_il ?? []).find((item) => {
    // SAFETY: Other members lack the organization that is compared here.
    const visitor = item as Visitor | undefined;
    return (
      visitor?._c === "Visitor" && visitor.marketingCloudOrgID === organization
    );
  }) as Visitor | undefined;
  if (existing) {
    return existing;
  }
  const config = normalize(given);
  const optIn = ensureOptIn(page, config);
  const partitioned =
    /Firefox\//u.test(navigator.userAgent) &&
    !readIdCookie(`AMCV_${organization}`) &&
    Boolean(config.whitelistParentDomain);
  if (embedded(host) && (partitioned || !storesCookies())) {
    const frame = createFrameVisitor(page, organization, config);
    frame.init();
    return frame;
  }
  const visitor = createVisitor(page, organization, config, optIn);
  visitor.init();
  if (config.whitelistIframeDomains?.length) {
    serveFrames(page, visitor, config.whitelistIframeDomains);
  }
  return visitor;
};
