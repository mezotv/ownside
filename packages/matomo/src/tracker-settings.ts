import { isFields } from "@ownside/core/values";

import type { CustomVariable, VariableScope } from "./custom-values.js";
import { hasContent } from "./ecommerce.js";
import { reportError } from "./page.js";
import { TrackerBase } from "./tracker-base.js";
import type { CustomData, Label, Scalar, Title, Value } from "./types.js";
import {
  absoluteUrl,
  cleanDomain,
  encode,
  hostOf,
  pathOf,
  sameHost,
  schemeOf,
} from "./url.js";
import { visitorParameter } from "./visitor.js";

type List = string | string[];
const toList = (value: List, separator?: string) => {
  if (Array.isArray(value)) {
    return [...value];
  }
  return separator ? value.split(separator) : [value];
};
const isRoot = (path: string) => ["", "/", "/*"].includes(path);
const sites = new Set(["Lax", "None", "Strict"]);

/** The setters and getters that snippets call before and between requests. */
export abstract class TrackerSettings extends TrackerBase {
  setTrackerUrl(url: string) {
    this.settings.trackerUrl = url;
  }

  getTrackerUrl() {
    return this.settings.trackerUrl;
  }

  setAPIUrl(url: string) {
    this.settings.apiUrl = url;
  }

  /** The address of the Matomo installation. */
  getMatomoUrl() {
    if (this.settings.apiUrl) {
      return this.settings.apiUrl;
    }
    const [url = ""] = absoluteUrl(this.settings.trackerUrl).split("?");
    const folder = url.endsWith(".php")
      ? url.slice(0, url.lastIndexOf("/") + 1)
      : url;
    return folder.endsWith("/js/") ? folder.slice(0, -3) : folder;
  }

  getPiwikUrl() {
    return this.getMatomoUrl();
  }

  setSiteId(siteId: Label) {
    this.settings.siteId = siteId;
  }

  getSiteId() {
    return this.settings.siteId;
  }

  setUserId(userId: Value) {
    if (hasContent(userId)) {
      this.settings.userId = userId;
    }
  }

  resetUserId() {
    this.settings.userId = "";
  }

  getUserId() {
    return this.settings.userId;
  }

  setVisitorId(visitorId: string) {
    if (/[\da-f]{16}/iu.test(visitorId)) {
      this.visitor.id = visitorId;
    } else {
      reportError(`Matomo expects a visitor ID of 16 hex digits: ${visitorId}`);
    }
  }

  getVisitorInfo() {
    if (!this.jar.readOwn("id")) {
      this.visitor.store();
    }
    return this.visitor.read();
  }

  getVisitorId() {
    return this.getVisitorInfo()[1];
  }

  getAttributionInfo() {
    return this.attribution.info();
  }

  getAttributionCampaignName() {
    return this.attribution.info()[0];
  }

  getAttributionCampaignKeyword() {
    return this.attribution.info()[1];
  }

  getAttributionReferrerTimestamp() {
    return this.attribution.info()[2];
  }

  getAttributionReferrerUrl() {
    return this.attribution.info()[3];
  }

  /** Data for every request. Pass a record, or a key and a value. */
  setCustomData(data: CustomData | string, value?: Value) {
    const { customData } = this.settings;
    this.settings.customData =
      data === null || isFields(data) ? data : { ...customData, [data]: value };
  }

  getCustomData() {
    return this.settings.customData;
  }

  setCustomRequestProcessing(process: (request: string) => string) {
    this.settings.process = process;
  }

  appendToTrackingUrl(parameters: string) {
    this.settings.appendToUrl = parameters;
  }

  setCustomDimension(id: Label, value?: Scalar) {
    this.custom.setDimension(id, value);
  }

  getCustomDimension(id: Label) {
    return this.custom.dimension(id);
  }

  deleteCustomDimension(id: Label) {
    this.custom.deleteDimension(id);
  }

  setCustomVariable(
    index: Label,
    name: Scalar,
    value?: Scalar,
    scope: VariableScope = "visit"
  ) {
    this.custom.setVariable(index, name, value, scope);
  }

  getCustomVariable(
    index: Label,
    scope: VariableScope = "visit"
  ): CustomVariable | false {
    return this.custom.variable(index, scope);
  }

  deleteCustomVariable(index: Label, scope: VariableScope = "visit") {
    if (this.custom.variable(index, scope)) {
      this.custom.setVariable(index, "", "", scope);
    }
  }

  deleteCustomVariables(scope: VariableScope) {
    this.custom.clearVariables(scope);
  }

  storeCustomVariablesInCookie() {
    this.custom.storesVisit = true;
  }

  /** Kept for old snippets. Requests do not delay a link any more. */
  setLinkTrackingTimer(milliseconds: number) {
    this.settings.linkDelay = milliseconds;
  }

  getLinkTrackingTimer() {
    return this.settings.linkDelay;
  }

  setDownloadExtensions(extensions: List) {
    this.settings.downloadExtensions = toList(extensions, "|");
  }

  addDownloadExtensions(extensions: List) {
    this.settings.downloadExtensions.push(...toList(extensions, "|"));
  }

  removeDownloadExtensions(extensions: List) {
    const removed = new Set(toList(extensions, "|"));
    this.settings.downloadExtensions = this.settings.downloadExtensions.filter(
      (name) => !removed.has(name)
    );
  }

  /** Domains that belong to this site, such as "*.example.com". */
  setDomains(domains: List) {
    const list = toList(domains).map(String);
    const { domain } = this.settings;
    const included = list.some(
      (entry) => sameHost(domain, cleanDomain(entry)) || !isRoot(pathOf(entry))
    );
    this.settings.domains = included ? list : [...list, domain];
  }

  setExcludedReferrers(referrers: List) {
    this.settings.excludedReferrers = toList(referrers);
  }

  enableCrossDomainLinking() {
    this.settings.crossDomain = true;
  }

  disableCrossDomainLinking() {
    this.settings.crossDomain = false;
  }

  isCrossDomainLinkingEnabled() {
    return this.settings.crossDomain;
  }

  setCrossDomainLinkingTimeout(seconds: number) {
    this.settings.crossDomainSeconds = seconds;
  }

  getCrossDomainLinkingUrlParameter() {
    return `${visitorParameter}=${encode(this.visitor.linkValue(this.getVisitorId()))}`;
  }

  setIgnoreClasses(classes: List) {
    this.settings.ignoreClasses = toList(classes);
  }

  setDownloadClasses(classes: List) {
    this.settings.downloadClasses = toList(classes);
  }

  setLinkClasses(classes: List) {
    this.settings.linkClasses = toList(classes);
  }

  setRequestMethod(method?: string) {
    this.settings.method = (method || "GET").toUpperCase();
    if (this.settings.method === "GET") {
      this.settings.beacon = false;
    }
  }

  setRequestContentType(type?: string) {
    this.settings.contentType =
      type || "application/x-www-form-urlencoded; charset=UTF-8";
  }

  alwaysUseSendBeacon() {
    this.settings.beacon = true;
  }

  disableAlwaysUseSendBeacon() {
    this.settings.beacon = false;
  }

  /** Matomo 4 removed this value. The call has no effect. */
  // oxlint-disable-next-line class-methods-use-this -- The queue calls it on a tracker.
  setGenerationTimeMs(milliseconds?: number) {
    reportError(
      `Matomo ignores setGenerationTimeMs(${milliseconds}). Use setPagePerformanceTiming.`
    );
  }

  setPagePerformanceTiming(...milliseconds: (Label | undefined)[]) {
    try {
      this.timing.setCustom(milliseconds.slice(0, 6));
    } catch (error) {
      reportError(`setPagePerformanceTiming: ${String(error)}`);
    }
  }

  disablePerformanceTracking() {
    this.timing.enabled = false;
  }

  setReferrerUrl(url: string) {
    this.settings.referrer = url;
  }

  setReferrerUrlMaxLength(length: number) {
    this.settings.referrerLength = length;
  }

  setCustomUrl(url: string) {
    const base = this.settings.href;
    if (schemeOf(url)) {
      this.settings.customUrl = url;
    } else if (url.startsWith("/")) {
      this.settings.customUrl = `${schemeOf(base)}://${hostOf(base)}${url}`;
    } else {
      const [folder = ""] = this.attribution.clean(base).split("?");
      this.settings.customUrl = `${folder.slice(0, folder.lastIndexOf("/") + 1)}${url}`;
    }
  }

  getCurrentUrl() {
    return this.address;
  }

  setDocumentTitle(title: Title) {
    this.settings.title = title;
  }

  setPageViewId(id: string) {
    this.settings.pageViewId = id;
    this.settings.pageViewIdFixed = true;
  }

  getPageViewId() {
    return this.settings.pageViewId;
  }

  setIgnoreCampaignsForReferrers(referrers: List) {
    this.settings.ignoreCampaignReferrers = toList(referrers);
  }

  setIgnoreCampaignAttributionForSources(sources: List) {
    this.settings.ignoreCampaignSources = toList(sources);
  }

  setCampaignNameKey(names: List) {
    this.settings.campaignNames = toList(names);
  }

  setCampaignKeywordKey(names: List) {
    this.settings.campaignKeywords = toList(names);
  }

  disableCampaignParameters() {
    this.settings.campaigns = false;
  }

  setConversionAttributionFirstReferrer(enabled: boolean) {
    this.settings.firstReferrer = enabled;
  }

  setExcludedQueryParams(names: List) {
    this.settings.excludedParameters = toList(names);
  }

  discardHashTag(enabled: boolean) {
    this.settings.discardHash = enabled;
  }

  setCookieNamePrefix(prefix: string) {
    this.jar.prefix = prefix;
    this.custom.reload();
  }

  setCookieDomain(domain: string) {
    const cleaned = cleanDomain(domain);
    if (!this.jar.disabled && !this.jar.canUse(cleaned)) {
      reportError(`Matomo cannot write a cookie for the domain ${domain}`);
      return;
    }
    this.jar.domain = cleaned;
  }

  getCookieDomain() {
    return this.jar.domain;
  }

  setCookiePath(path: string) {
    this.jar.path = path;
  }

  getCookiePath() {
    return this.jar.path;
  }

  setSecureCookie(enabled: boolean) {
    if (enabled && window.location.protocol !== "https:") {
      reportError("Matomo cannot use secure cookies on an http page.");
      return;
    }
    this.jar.secure = enabled;
  }

  setCookieSameSite(value: string) {
    let site = `${value.charAt(0).toUpperCase()}${value.slice(1).toLowerCase()}`;
    if (!sites.has(site)) {
      reportError(`Matomo expects Lax, None or Strict, not ${value}.`);
      return;
    }
    if (site === "None") {
      if (window.location.protocol === "https:") {
        this.jar.secure = true;
      } else {
        reportError("SameSite=None needs https. Matomo uses Lax instead.");
        site = "Lax";
      }
    }
    this.jar.sameSite = site;
  }

  hasCookies() {
    return this.jar.enabled;
  }

  areCookiesEnabled() {
    return !this.jar.disabled;
  }

  getCookie(name: string) {
    return this.jar.readOwn(name) ?? null;
  }

  /** Store a cookie that Matomo removes together with its own cookies. */
  setSessionCookie(name: string, value: Label, milliseconds?: number) {
    if (!name) {
      throw new TypeError("Missing cookie name");
    }
    this.jar.own(name);
    this.jar.writeOwn(
      name,
      value,
      milliseconds ?? this.settings.sessionTimeout
    );
  }

  setVisitorCookieTimeout(seconds: number) {
    this.settings.visitorTimeout = seconds * 1000;
  }

  setSessionCookieTimeout(seconds: number) {
    this.settings.sessionTimeout = seconds * 1000;
  }

  getSessionCookieTimeout() {
    return this.settings.sessionTimeout;
  }

  setReferralCookieTimeout(seconds: number) {
    this.settings.referrerTimeout = seconds * 1000;
  }

  enableFileTracking() {
    this.settings.fileTracking = true;
  }

  /** Browsers no longer show prerendered pages in a way that this option used. */
  setCountPreRendered(enabled: boolean) {
    this.settings.countPrerendered = enabled;
  }

  disableBrowserFeatureDetection() {
    this.settings.detectFeatures = false;
    this.features.clear();
    this.sender.releaseForHints();
  }

  enableBrowserFeatureDetection() {
    this.settings.detectFeatures = true;
    this.features.detect();
  }
}
