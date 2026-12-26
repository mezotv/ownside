import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import {
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";

import type { ElementRule } from "./selectors.js";
import type { AddressMatch } from "./text.js";
import { matchesAddress } from "./text.js";

export interface PageFacts {
  path?: string | undefined;
  referrer?: string | undefined;
  title?: string | undefined;
  url?: string | undefined;
}
/** Replaces what is reported about a page. "rule" asks for an address to match. */
export type MaskUrlFunction = (
  page: PageFacts,
  kind: "rule" | "track"
) => PageFacts;
/** Returns a signed token of the current user for protected articles. */
export type IdentityTokenProvider = () => Promise<string> | string;
/** Values from `aptrinsic.c`, or from the settings of the account. */
export type PxSetting =
  | Value
  | Element
  | IdentityTokenProvider
  | MaskUrlFunction;

/** Options that PX reads from `aptrinsic.c`. Any other known setting also works. */
export interface PxConfig {
  autoClickTrack?: boolean;
  autoTrack?: boolean;
  autoTrackHash?: boolean;
  autoTrackPage?: boolean;
  contentProxyDomain?: string;
  cssNonce?: string;
  elementAttributeDenyMap?: Record<string, string[]>;
  elementAttributeWhitelist?: string[];
  enableSessionRecording?: boolean;
  enableTag?: boolean;
  engagementExcludeUrl?: string[];
  espProxyDomain?: string;
  excludeUrls?: string[];
  filterType?: "exclude" | "mask";
  filterUrls?: string[];
  fullDomainCookie?: boolean;
  htmlSanitization?: boolean;
  htmlSanitizationAllowedDomains?: string[];
  identityTokenProvider?: IdentityTokenProvider;
  keyboardTriggerClick?: boolean;
  localStorageCookie?: boolean;
  maskUrlFunction?: MaskUrlFunction;
  nameParamFilterType?: "exclude" | "mask";
  namedParamFilter?: string[];
  pageViewDelay?: number;
  recordingProxyDomain?: string;
  sameSiteCookie?: "Lax" | "None" | "Strict";
  secureCookie?: boolean;
  sessionCookieTTL?: number;
  trackPageTitles?: boolean;
  usePOST?: boolean;
  useTrackEventBatching?: boolean;
  widgetEnabled?: boolean;
  [name: string]: PxSetting;
}

const defaults = {
  allowBlankSrc: false,
  allowCrossDomain: false,
  allowTraverseSkip: false,
  angularAddEventListener: false,
  angularMutationObserver: false,
  autoClickTrack: true,
  autoTrack: true,
  autoTrackHash: false,
  autoTrackPage: true,
  badgeIframeScanInterval: 250,
  badgeRefreshInterval: 5,
  badgeRepositionInterval: 500,
  badgeUseInterval: false,
  badgesUseFixedPosition: false,
  cleanIframeCache: false,
  clearIdentityOnSessionExpiry: false,
  clientSideEngagementTracking: false,
  coalesceIframeBadgeScan: false,
  crossOriginStyle: false,
  crossProductEngagement: false,
  crossSubDomainGuide: false,
  dchEnabled: false,
  delayClickEvent: false,
  delayClickEventTime: 2000,
  disableEngagementReposition: false,
  disableLogs: false,
  discoverTopWindowPath: false,
  dockMapper: false,
  elementAttributeDenyMap: {},
  elementAttributeWhitelist: [],
  elementClickToPointer: false,
  enableBadge: true,
  enableFullStory: false,
  enableIdentifyFromIFrame: false,
  enableKcSecureArticle: false,
  enableModalBodyScroll: true,
  enableSessionRecording: false,
  enableTag: true,
  engagementCallDelay: 750,
  engagementEditorV2AutoSave: false,
  engagementExcludeUrl: [],
  evaluateEngRuleOnNavigation: false,
  excludeUrls: [],
  fetchKcType: "automatic",
  filterType: "mask",
  filterUrls: [],
  framesetMode: false,
  fullDomainCookie: false,
  guideAdvanceOnHover: false,
  htmlSanitization: false,
  htmlSanitizationCustomButtons: false,
  iframeModeEnabled: true,
  kcAllowedFuncNames: [],
  kcDisplayType: "default",
  kcPositionType: "injection",
  keepRuleUrlHash: false,
  keyboardTriggerClick: false,
  localStorageCookie: false,
  mapperResizeFullHeightBody: false,
  mapperResizeFullHeightElements: false,
  maxEngagementCalls: 1,
  multipleProductsPerDomain: true,
  nameParamFilterType: "mask",
  namedParamFilter: [],
  newProductMapper: true,
  pageViewDelay: 0,
  queryParamsInHash: false,
  requestTimeoutCritical: 0,
  requestTimeoutDefault: 0,
  secureCookie: false,
  sessionCookieTTL: 1_800_000,
  sessionRecordingUploadInterval: 60_000,
  setSessionExternally: false,
  skipChecksumForEngagementIds: [],
  strictCSP: false,
  strictProductVerification: false,
  stripSafeUrlProtocol: true,
  supportAutoHashChangeDetection: false,
  supportFixedPosition: false,
  textMatchEnabled: false,
  tooltipDynamicReposition: false,
  trackEventBatchDuration: 10_000,
  trackEventBatchSize: 20,
  trackEventBatchTypes: ["click"],
  trackLevel: 3,
  trackPageTitles: false,
  usePOST: false,
  usePointerEvent: true,
  useSessionStorageEditorToken: false,
  useSessionStorageForRedirect: false,
  useTopWindowConfig: false,
  useTrackEventBatching: false,
  usesShadowDom: false,
  viewAlignedScroll: false,
  widgetEnabled: false,
} satisfies Fields;
/** Settings without a default that PX accepts. */
const optional = [
  "actAsTopWindow",
  "storageProxyDomain",
  "widgetFileEndpoint",
  "assertion",
  "contentProxyDomain",
  "cssFileEndpoint",
  "cssNonce",
  "customEmbedAllowedDomains",
  "embeddedBotDelay",
  "engagementChecksumFileUrl",
  "espProxyDomain",
  "htmlSanitizationAllowedDomains",
  "htmlSanitizationAllowedSchemes",
  "overrideBotSearchContextUrl",
  "recordingProxyDomain",
  "sameSiteCookie",
  "scrollToArea",
  "trustedOrigin",
  "widgetNonce",
] as const;
type Known = keyof typeof defaults | (typeof optional)[number];
const names = new Set<string>([...Object.keys(defaults), ...optional]);

const isMissing = (value: Value) =>
  (isText(value) && value.trim() === "") ||
  (Array.isArray(value) && value.length === 0);
const secured = (domain: string) =>
  domain.startsWith("http") ? domain : `https://${domain}`;

export type Feature = "click" | "engagementPull" | "form" | "identify" | "page";

/** The settings in use: those of the page win over those of the account. */
export class Settings {
  mask: MaskUrlFunction | undefined;
  tokenProvider: IdentityTokenProvider | undefined;
  eventRoot: Element | undefined;
  /** The settings of the account as PX sent them. */
  server: Fields | undefined;
  /** Looks for an element inside of the frames of the page. */
  findInFrames: ((rule: ElementRule) => Element | undefined) | undefined;
  /** The visitor refused with `enableTag`. No answer of the account undoes it. */
  isRefused = false;
  readonly #locked = new Set<string>();
  readonly #values = new Map<string, Value>(Object.entries(defaults));
  /** Settings of the page. Later answers of the server do not replace them. */
  applyPage(config: PxConfig) {
    const { identityTokenProvider, maskUrlFunction, sfdcTemplate, ...rest } =
      config;
    this.mask = maskUrlFunction ?? this.mask;
    this.tokenProvider = identityTokenProvider ?? this.tokenProvider;
    if (sfdcTemplate instanceof Element) {
      this.eventRoot = sfdcTemplate;
    }
    const data = Object.entries(rest).filter(
      (entry): entry is [string, Value] =>
        !isCallable(entry[1]) && !(entry[1] instanceof Element)
    );
    this.#apply(Object.fromEntries(data), true, false);
  }
  applyServer(config: Value) {
    if (isFields(config)) {
      this.server = config;
      this.#apply(config, false, false);
    }
  }
  /** Change a setting even when the page has fixed it. */
  force(name: Known, value: Value) {
    this.#apply({ [name]: value }, true, true);
  }
  get(name: Known) {
    return this.#values.get(name);
  }
  is(name: Known) {
    const isStopped = name === "enableTag" && this.isRefused;
    return !isStopped && Boolean(this.#values.get(name));
  }
  number(name: Known) {
    const value = this.#values.get(name);
    return isNumber(value) ? value : 0;
  }
  text(name: Known) {
    const value = this.#values.get(name);
    return isText(value) ? value : undefined;
  }
  /** Match an address in the way that the account has chosen. */
  matches(
    patterns: string | readonly string[],
    address: string,
    options: AddressMatch = {}
  ) {
    const isProtocolKept = !this.is("stripSafeUrlProtocol");
    return matchesAddress(patterns, address, { ...options, isProtocolKept });
  }
  list(name: Known) {
    return listOf(this.#values.get(name)).filter((item) => isText(item));
  }
  /** Attributes of an element type that must not be reported. */
  denied(tagName: string): string[] | undefined {
    const map = this.#values.get("elementAttributeDenyMap");
    const list = isFields(map) ? map[tagName] : undefined;
    return isPresent(list)
      ? listOf(list).filter((item) => isText(item))
      : undefined;
  }
  isEnabled(feature: Feature) {
    const level = this.number("trackLevel");
    switch (feature) {
      case "click": {
        return level >= 2;
      }
      case "form": {
        return level >= 1;
      }
      case "page": {
        return level > 0 && this.is("autoTrackPage");
      }
      default: {
        return true;
      }
    }
  }
  get api() {
    const domain = this.text("espProxyDomain") ?? "https://esp.aptrinsic.com";
    return `${secured(domain)}/rte`;
  }
  /** What PX adds itself to. A page made of frames has no usual body. */
  get root() {
    return this.is("framesetMode") ? document.documentElement : document.body;
  }
  get search() {
    const domain = this.text("espProxyDomain") ?? "https://esp.aptrinsic.com";
    return `${secured(domain)}/dch-search`;
  }
  get content() {
    return secured(
      this.text("contentProxyDomain") ?? "https://web-sdk.aptrinsic.com"
    );
  }
  get recording() {
    const domain =
      this.text("recordingProxyDomain") ?? "https://recording.aptrinsic.com";
    return `${secured(domain)}/api/session-recording`;
  }
  #apply(config: Fields, isLocking: boolean, isForced: boolean) {
    for (const [name, value] of Object.entries(config)) {
      const isOpen = isForced || !this.#locked.has(name);
      if (names.has(name) && isOpen && !isMissing(value)) {
        this.#values.set(name, value);
        if (isLocking) {
          this.#locked.add(name);
        }
      }
    }
    if (!this.is("autoTrack")) {
      this.#values.set("trackLevel", 0);
    } else if (!this.is("autoClickTrack")) {
      this.#values.set("trackLevel", 1);
    }
  }
}
