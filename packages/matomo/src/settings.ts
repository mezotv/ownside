import type { CustomData, Label, Title } from "./types.js";
import { cleanDomain, decode, originalPage } from "./url.js";

const minute = 60_000;
const day = 1440 * minute;

const referrer = () => {
  try {
    return window.top?.document.referrer || document.referrer;
  } catch {
    // The top page belongs to another site.
  }
  try {
    return window.parent.document.referrer || document.referrer;
  } catch {
    return document.referrer;
  }
};

const extensions =
  "3mf|7z|aac|apk|arc|arj|asc|asf|asx|avi|azw3|bin|bz|bz2|csv|deb|dmg|doc|docx|epub|exe|flv|gif|gz|gzip|hqx|ibooks|jar|jpeg|jpg|js|md5|mobi|mov|movie|mp2|mp3|mp4|mpg|mpeg|msi|msp|obj|odb|odf|odg|ods|odt|ogg|ogv|pdf|phps|png|ply|ppt|pptx|qt|qtm|ra|ram|rar|rpm|rtf|sea|sha|sha256|sha512|sig|sit|stl|tar|tbz|tbz2|tgz|torrent|txt|wav|wma|wmv|wpd|xls|xlsx|xml|xz|z|zip";

export interface Settings {
  apiUrl: string;
  appendToUrl: string;
  beacon: boolean;
  campaignKeywords: string[];
  campaignNames: string[];
  campaigns: boolean;
  contentType: string;
  countPrerendered: boolean;
  crossDomain: boolean;
  crossDomainSeconds: number;
  customData: CustomData | undefined;
  customUrl: string;
  detectFeatures: boolean;
  discardHash: boolean;
  doNotTrack: boolean;
  domain: string;
  domains: string[];
  downloadClasses: string[];
  downloadExtensions: string[];
  excludedParameters: string[];
  excludedReferrers: string[];
  fileTracking: boolean;
  firstReferrer: boolean;
  href: string;
  ignoreCampaignReferrers: string[];
  ignoreCampaignSources: string[];
  ignoreClasses: string[];
  linkClasses: string[];
  linkDelay: number;
  linkTracking: boolean;
  method: string;
  pageViewId: string;
  pageViewIdFixed: boolean;
  process: ((request: string) => string) | undefined;
  referrer: string;
  referrerLength: number;
  referrerTimeout: number;
  sessionTimeout: number;
  siteId: Label;
  title: Title;
  trackerUrl: string;
  userId: Label;
  visitorTimeout: number;
}

/** Everything that Matomo's setters can change for one tracker. */
export const createSettings = (trackerUrl: string, siteId: Label): Settings => {
  const page = originalPage(document.domain, window.location.href, referrer());
  const domain = cleanDomain(page.name);
  return {
    apiUrl: "",
    appendToUrl: "",
    beacon: true,
    campaignKeywords: [
      "pk_kwd",
      "mtm_kwd",
      "piwik_kwd",
      "matomo_kwd",
      "utm_term",
    ],
    campaignNames: [
      "pk_campaign",
      "mtm_campaign",
      "piwik_campaign",
      "matomo_campaign",
      "utm_campaign",
      "utm_source",
      "utm_medium",
    ],
    campaigns: true,
    contentType: "application/x-www-form-urlencoded; charset=UTF-8",
    countPrerendered: false,
    crossDomain: false,
    crossDomainSeconds: 180,
    customData: undefined,
    customUrl: "",
    detectFeatures: true,
    discardHash: false,
    doNotTrack: false,
    domain,
    domains: [domain],
    downloadClasses: [],
    downloadExtensions: extensions.split("|"),
    excludedParameters: [],
    excludedReferrers: [".paypal.com"],
    fileTracking: false,
    firstReferrer: false,
    href: decode(page.href),
    ignoreCampaignReferrers: ["chatgpt.com", "chat.openai.com"],
    ignoreCampaignSources: ["chatgpt.com", "perplexity", "copilot.com"],
    ignoreClasses: [],
    linkClasses: [],
    linkDelay: 500,
    linkTracking: false,
    method: "GET",
    pageViewId: "",
    pageViewIdFixed: false,
    process: undefined,
    referrer: decode(page.referrer),
    referrerLength: 1024,
    referrerTimeout: 182.5 * day,
    sessionTimeout: 30 * minute,
    siteId,
    title: document.title,
    trackerUrl,
    userId: "",
    visitorTimeout: 393 * day,
  };
};
