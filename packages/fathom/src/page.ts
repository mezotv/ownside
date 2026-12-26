import { readStorage } from "@ownside/core/storage";

import type { FathomOptions } from "./types.js";

export const optOutKey = "blockFathomTracking";

const queryFields = new Set([
  "action",
  "gclid",
  "keyword",
  "msclkid",
  "name",
  "pagename",
  "q",
  "ref",
  "s",
  "tab",
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
  "utm_term",
  "via",
]);

/** Keep campaign and search fields. Everything else in the query stays on the page. */
export const campaignQuery = (search: string) => {
  const fields = new Map<string, string>();
  for (const pair of search.replace(/^\?/u, "").split("&")) {
    const [name = "", value = "undefined"] = pair.split("=");
    try {
      const field = decodeURIComponent(name);
      if (queryFields.has(field)) {
        fields.set(field, decodeURIComponent(value));
      }
    } catch {
      // Skip a malformed field and keep the others.
    }
  }
  return JSON.stringify(Object.fromEntries(fields));
};

const resolve = (address: string) =>
  URL.canParse(address, document.baseURI)
    ? new URL(address, document.baseURI)
    : location;

export const pageLocation = ({ canonical = true }: FathomOptions) => {
  const link =
    canonical &&
    document.querySelector<HTMLLinkElement>('link[rel="canonical"][href]');
  return link ? resolve(link.href) : location;
};

export const explicitLocation = (address: string) => resolve(address);

export const pageHost = ({ hostname, protocol }: URL | Location) =>
  `${protocol}//${hostname}`;

export const externalReferrer = (host: string) =>
  document.referrer.includes(host) ? "" : document.referrer;

export const trackingAllowed = ({
  excludedDomains = [],
  includedDomains = [],
  honorDnt = false,
}: FathomOptions) => {
  const { hostname } = location;
  const refused = honorDnt && navigator.doNotTrack === "1";
  const included =
    !includedDomains.length || includedDomains.includes(hostname);
  return (
    !readStorage("localStorage", optOutKey) &&
    !refused &&
    !excludedDomains.includes(hostname) &&
    included
  );
};
