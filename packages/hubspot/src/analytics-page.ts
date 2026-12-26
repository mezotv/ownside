import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  isBlank,
  withFirstAddress,
  withFirstReferrer,
} from "./analytics-address.js";
import type { Parameters } from "./analytics-address.js";

/** Facts about the page that HubSpot's CMS or a single-page site provides. */
export interface PageState {
  canonicalUrl?: string;
  contentMetadata?: Fields;
  contentType?: string;
  pageId?: number | string;
  path?: string;
  referrerPath?: string;
  relCanonicalUrl?: string;
  targetedContentMetadata?: Value[];
}
/** The address and referrer from before a redirect or a clean-up. */
export interface FirstAddress {
  referrer?: string | undefined;
  url?: string | undefined;
}

const metadataNames = [
  ["cpi", "contentPageId"],
  ["cgi", "contentGroupId"],
  ["cfi", "contentFolderId"],
  ["lpi", "legacyPageId"],
  ["abi", "abTestId"],
  ["lvi", "languageVariantId"],
  ["lvc", "languageCode"],
] as const;

const referrerOf = (host: () => Document) => {
  try {
    return host().referrer;
  } catch {
    // Pages of another site do not tell their referrer.
    return "";
  }
};
export const pageReferrer = (first?: string) =>
  referrerOf(() => window.top?.document ?? document) ||
  referrerOf(() => window.parent.document) ||
  document.referrer ||
  first ||
  "";

export const clientParameters = (fingerprint?: string): Parameters => {
  const values: Parameters = new Map<string, Value>([
    ["sd", `${screen.width}x${screen.height}`],
    ["cd", `${screen.colorDepth}-bit`],
    ["cs", document.characterSet],
    ["ln", navigator.language.toLowerCase()],
  ]);
  if (fingerprint) {
    values.set("bfp", fingerprint);
  }
  return values;
};

const metadataParameters = (metadata: Fields) => {
  const values: Parameters = new Map();
  for (const [name, key] of metadataNames) {
    values.set(name, metadata[key]);
  }
  const { correlationId, experimentId } = fieldsOf(metadata.mabData);
  if (!isBlank(correlationId) && !isBlank(experimentId)) {
    values.set("mabci", correlationId);
    values.set("mabei", experimentId);
  }
  values.set("scpct", metadata.scpContentType);
  values.set("icv", metadata.inChatView);
  return values;
};

interface PageOptions {
  first: FirstAddress;
  /** The visit has seen one page at most. */
  isFirstPage: boolean;
  page: PageState;
  portalId: Value;
}
export const pageParameters = ({
  first,
  isFirstPage,
  page,
  portalId,
}: PageOptions): Parameters => {
  const values: Parameters = new Map();
  const put = (name: string, value: Value) => {
    if (!isBlank(value)) {
      values.set(name, value);
    }
  };
  values.set("v", 1.1);
  if (isPresent(portalId)) {
    values.set("a", portalId);
  }
  put("pi", page.pageId);
  put("ct", page.contentType);
  put("ccu", page.canonicalUrl);
  if (page.path) {
    values.set("po", page.path);
    if (isFirstPage) {
      const path = withFirstAddress(page.path, first.url);
      values.set("po", path);
      values.set("qo", path !== page.path);
      values.set("opo", page.path);
    }
  }
  put("rpo", page.referrerPath);
  if (isBlank(page.canonicalUrl)) {
    put("rcu", page.relCanonicalUrl);
  }
  if (isFields(page.contentMetadata)) {
    for (const [name, value] of metadataParameters(page.contentMetadata)) {
      put(name, value);
    }
  }
  const targets = listOf(page.targetedContentMetadata)
    .slice(0, 5)
    .map((target) => listOf(target))
    .filter(({ length }) => length === 3)
    .map((target) => target.join("-"));
  if (targets.length > 0) {
    values.set("tc", targets);
  }
  const referrer = pageReferrer(first.referrer);
  if (referrer) {
    const complete = withFirstReferrer(referrer, first.referrer);
    values.set("r", complete);
    if (complete !== referrer) {
      values.set("rqo", true);
      values.set("orf", referrer);
    }
  }
  const { href } = location;
  const address = withFirstAddress(href, first.url);
  values.set("pu", address);
  if (address !== href) {
    values.set("puqo", true);
    values.set("opu", href);
  }
  put("t", document.title);
  return values;
};

export const canonicalLink = () =>
  document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
export const linkParameters = () => {
  const text = location.search || location.hash;
  const values = new URLSearchParams(text.replace(/^[#?]/u, ""));
  const read = (name: string) => textOf(values.get(name)) || undefined;
  return {
    email: read("__hs_email"),
    fingerprint: read("__hsfp"),
    visit: read("__hssc"),
    visitor: read("__hstc"),
  };
};
export type LinkParameters = ReturnType<typeof linkParameters>;
