import { readCookie } from "@ownside/core/cookies";
import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { halfHour } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import { emailTool, knownEmailName } from "./creative-rules.js";
import { leadingNumber } from "./page-values.js";
import { versions } from "./sender.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";

export type CreativeCategory = "live-sms" | "marketing";
/** The data that Attentive's page needs to draw a creative. */
export interface AttentiveCreative {
  category: CreativeCategory;
  /** Settings of the creative. `creativeConfig` holds its pages and design. */
  config: Fields & { creativeConfig: Fields; trackingParams: Fields };
  /** The page that draws the creative. */
  contentUrl: string;
  creativeId: string;
}
export interface CreativeRequest {
  anonymousId?: string | undefined;
  categories: readonly CreativeCategory[];
  creativeId?: number | string | undefined;
  filter?: string | undefined;
  userId: string;
}

const viewsName = "__attentive_pv";
const referrerName = "__attentive_ss_referrer";
const organic = "ORGANIC";
const campaignName = "__attentive_utm_param_";
const campaignParts = ["source", "campaign", "content", "medium", "term"];

export const linkParameter = (name: string) => {
  for (const pair of location.search.slice(1).split("&").toReversed()) {
    const [key, value] = pair.split("=");
    if (key === name) {
      return value;
    }
  }
};

/** Remember the campaign that brought the visitor until the browser closes. */
export const keepCampaign = (cookies: Cookies) => {
  for (const pair of location.search.slice(1).split("&")) {
    const [name = "", value = "undefined"] = pair.split("=");
    const part = name.toLowerCase().replace(/^utm_/u, "");
    if (/^utm_/iu.test(name) && campaignParts.includes(part)) {
      cookies.set(`${campaignName}${part}`, value);
    }
  }
};

const pageViews = () => Math.trunc(leadingNumber(readCookie(viewsName)));
export const countView = (cookies: Cookies) =>
  cookies.set(viewsName, String(pageViews() + 1), halfHour());

/** The page that led to this visit, kept for half an hour. */
const visitReferrer = (cookies: Cookies) => {
  const known = readCookie(referrerName);
  if (known) {
    return known;
  }
  const referrer = document.referrer || organic;
  cookies.set(referrerName, referrer, halfHour());
  return referrer;
};

const outerPage = () => {
  try {
    const { document: page } = window.top ?? window;
    return { referrer: page.referrer, url: page.location.href };
  } catch {
    // The page is inside a frame of another site.
    return { referrer: document.referrer, url: location.href };
  }
};

const address = (
  domain: string,
  request: CreativeRequest,
  rules: AttentiveSiteRules,
  settings: AttentiveSettings,
  referrer: string
) => {
  const page = outerPage();
  const { height, width } = rules.CUSTOM_DEVICE_SIZE?.() ?? {
    height: window.innerHeight,
    width: window.innerWidth,
  };
  const known =
    emailTool(settings) && readCookie(knownEmailName) === "true"
      ? "true"
      : rules.GET_EMAIL_CREATIVE_FILTER_PARAM?.();
  const query = new URLSearchParams({
    h: String(height),
    id: request.userId,
    l: page.url,
    pv: String(pageViews()),
    r: page.referrer,
    ss_ref: referrer,
    v: versions.creatives,
    w: String(width),
  });
  const optional = {
    a: request.anonymousId || rules.ANON_ID_PARAMS?.(),
    debug: rules.DEBUG_PASSWORD?.(),
    force_show_creative: request.creativeId,
    hasEmail: known,
    s: (request.filter || rules.GET_CREATIVE_FILTER_PARAM?.())?.replaceAll(
      '"',
      ""
    ),
    seid: linkParameter("attn-eid") || linkParameter("externalId"),
  };
  for (const [name, value] of Object.entries(optional)) {
    if (value) {
      query.set(name, String(value));
    }
  }
  for (const category of request.categories) {
    query.append("m", category);
  }
  return `https://${domain}/unrenderedCreative?${query}`;
};

const plainText = (value: Value) =>
  decodeURIComponent((textOf(value) ?? "").replaceAll("+", " "));
const unlessNull = (value: Value) => (value === "null" ? undefined : value);

const describe = (fields: Fields, domain: string) => ({
  companyMetadata: {
    allAttentiveTermsLinks: fields.allAttentiveTermsLinks || {},
    attentivePrivacyLink: fields.attentivePrivacyLink,
    attentiveTermsLink: fields.termsLink,
    companyAddress: fields.companyAddress,
    companyName: plainText(fields.companyName),
    companyPhone: fields.companyPhone,
    companyUrl: fields.companyUrl,
    country: fields.country,
    customerPrivacyLink: fields.privacyLink,
    customerTermsLink: fields.customerTermsLink,
    displayName: plainText(fields.displayName),
    emailAddress: fields.emailAddress,
    language: fields.language,
  },
  creativeConfig: parseFields(textOf(fields.creativeConfig)) ?? {},
  creativeParams: { showEmail: fields.showEmail ? "true" : "false" },
  deciders: fields.deciders || {},
  displayRules: fields.displayRules,
  overrides: {},
  trackingParams: {
    anonymousId: fields.anonymousId,
    attentiveAPI: fields.attentiveAPI,
    attnDomain: domain,
    companyExternalId: fields.encodedCompanyExternalId,
    creativeId: fields.creativeId,
    encodedSubscriberExternalId: fields.encodedSubscriberExternalId,
    environment: fields.environment,
    impressionId: fields.impressionId,
    isSubscriber: fields.isSubscriber,
    pageview: unlessNull(fields.pageview),
    pageviewRuleLowerBound: unlessNull(fields.pageviewRuleLowerBound),
    sourceUrl: fields.sourceUrl,
    subscriberChannels: fields.subscriberChannels,
    templateId: isText(fields.templateId)
      ? Math.trunc(leadingNumber(fields.templateId))
      : undefined,
    userId: fields.userId,
  },
});

const isWebAddress = (target: string) =>
  URL.canParse(target, location.href) &&
  /^https?:$/u.test(new URL(target, location.href).protocol);

const readCreative = (
  category: CreativeCategory,
  value: Value,
  domain: string
): AttentiveCreative | undefined => {
  const { contentUrl, renderingFields } = fieldsOf(value);
  if (
    !isText(contentUrl) ||
    !isWebAddress(contentUrl) ||
    !isFields(renderingFields)
  ) {
    return undefined;
  }
  const config = describe(renderingFields, domain);
  return {
    category,
    config,
    contentUrl,
    creativeId: String(renderingFields.creativeId),
  };
};

/** Move the marketing bubble out of the way of the live chat button. */
const separate = (marketing: AttentiveCreative, live: AttentiveCreative) => {
  const pages = listOf(marketing.config.creativeConfig.pages);
  const bubble = pages
    .filter((page) => isFields(page))
    .find(({ type }) => type === "bubble");
  const place = fieldsOf(bubble?.fields);
  const base = fieldsOf(live.config.creativeConfig.base);
  if (
    bubble &&
    (place.verticalPosition === undefined ||
      place.verticalPosition === "bottom") &&
    place.position === fieldsOf(base.fields).position
  ) {
    place.position = place.position === "left" ? "right" : "left";
  }
};

const readReply = (reply: Fields, domain: string) => {
  const lists =
    "renderingFields" in reply
      ? { marketing: [reply] }
      : fieldsOf(reply.creatives);
  const pick = (category: CreativeCategory) =>
    readCreative(category, listOf(fieldsOf(lists)[category])[0], domain);
  const marketing = pick("marketing");
  const live = pick("live-sms");
  if (marketing && live) {
    separate(marketing, live);
  }
  return [marketing, live].filter(isPresent);
};

const named = (names: readonly string[], prefix = "") =>
  Object.fromEntries(
    names
      .map((name) => [name, readCookie(`${prefix}${name}`)] as const)
      .filter(([, value]) => value !== undefined && (!prefix || value))
  );

interface FetchOptions {
  cookies: Cookies;
  domain: string;
  request: CreativeRequest;
  rules: AttentiveSiteRules;
  settings: AttentiveSettings;
  signal: AbortSignal;
}
/** Ask Attentive which creatives this visitor should see. */
export const fetchCreatives = async ({
  cookies,
  domain,
  request,
  rules,
  settings,
  signal,
}: FetchOptions) => {
  const referrer = visitReferrer(cookies);
  const response = await fetch(
    address(domain, request, rules, settings, referrer),
    {
      body: JSON.stringify({
        cookies: named(rules.cook ?? []),
        utmParams: named(campaignParts, campaignName),
        ...(referrer !== organic && { referrer }),
      }),
      method: "POST",
      signal,
    }
  );
  await rules.ON_FETCH_CREATIVES?.(response.clone());
  if (response.status !== 200) {
    return [];
  }
  const text = await response.text();
  return readReply(parseFields(text) ?? {}, domain);
};
