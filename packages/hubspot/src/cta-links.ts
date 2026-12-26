import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { LinkRecord } from "./link-record.js";

/** The facts that HubSpot adds to the links of a call to action. */
const names = new Set([
  "analyticsPageId",
  "audienceId",
  "campaignGuid",
  "campaignId",
  "canon",
  "canonicalUrl",
  "containerType",
  "contentGroupId",
  "contentType",
  "currentUrl",
  "encryptedPayload",
  "hsCtaAttrib",
  "hsfp",
  "hssc",
  "hstc",
  "hutk",
  "includeInitial",
  "pageId",
  "pageTitle",
  "pageUrl",
  "portalId",
  "redirectUrl",
  "referrer",
  "skip",
  "timeFinished",
  "timeStarted",
  "userAgent",
  "utk",
  "webInteractiveContentId",
  "webInteractiveId",
]);

const openSchemes = new Set(["http:", "https:", "mailto:", "sms:", "tel:"]);

export const linksIn = (elements: readonly HTMLElement[]) =>
  elements.flatMap((element) => [
    ...(element instanceof HTMLAnchorElement ? [element] : []),
    ...element.querySelectorAll("a"),
  ]);
/** Add facts to the web links among these. Other links keep their address. */
export const decorateLinks = (
  links: readonly HTMLAnchorElement[],
  facts: Fields,
  record?: LinkRecord
) => {
  for (const link of links) {
    const address = link.getAttribute("href") ?? "";
    const isWeb = /^https?:$/u.test(link.protocol);
    if (address && !address.startsWith("#") && isWeb) {
      const url = new URL(link.href);
      for (const [name, value] of Object.entries(facts)) {
        if (names.has(name) && value !== undefined && value !== null) {
          url.searchParams.set(name, String(value));
        }
      }
      const isAbsolute = /^(?:https?:)?\/\//iu.test(address);
      const after = isAbsolute
        ? url.href
        : url.pathname + url.search + url.hash;
      if (record) {
        record.write(link, after, textOf(facts.hutk));
      } else {
        link.setAttribute("href", after);
      }
    }
  }
};
/** Name the call to action in the address of HubSpot's redirect. */
export const redirectAddress = (
  address: string,
  config: Fields | undefined,
  { hutk, language }: Fields
) => {
  if (!URL.canParse(address)) {
    return address;
  }
  const url = new URL(address);
  const query = url.searchParams;
  const payload = query.get("encryptedPayload");
  if (!config || payload === null) {
    return address;
  }
  query.set("webInteractiveId", String(config.webInteractiveId));
  query.set("containerType", String(config.containerType));
  const optional = {
    audienceId: config.audienceId,
    campaignId: config.campaignGuid,
    hsLang: language,
    hutk,
    webInteractiveContentId: config.contentModelId,
  };
  for (const [name, value] of Object.entries(optional)) {
    if (value) {
      query.set(name, String(value));
    }
  }
  // HubSpot reads the payload from the end of the address.
  query.delete("encryptedPayload");
  // A plus sign of the payload is not a space.
  const written = /[?&]encryptedPayload=(?<payload>[^&#]*)/u.exec(address)
    ?.groups?.payload;
  const encoded = written?.includes("%")
    ? written
    : encodeURIComponent(written ?? payload);
  return `${url.href}&encryptedPayload=${encoded}`;
};
/** Follow a link, unless its address would run code in this page. */
export const openAddress = (address: string, isNewTab: boolean) => {
  if (
    !URL.canParse(address, location.href) ||
    !openSchemes.has(new URL(address, location.href).protocol)
  ) {
    return;
  }
  if (isNewTab && !navigator.userAgent.includes("Firefox")) {
    window.open(address, "_blank", "noopener");
  } else {
    location.href = address;
  }
};
