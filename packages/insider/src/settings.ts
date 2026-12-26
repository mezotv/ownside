import type { Fields, Value } from "@ownside/core/values";

import type { CampaignBuilder, CampaignSettings } from "./campaign-settings.js";
import type { RestartConditions } from "./single-page.js";
import type { SystemRules } from "./system-rules.js";
import { basicPhoneNumbers } from "./templates/phone.js";
import type { PhoneNumbers } from "./templates/phone.js";
import type { WheelSettings } from "./templates/wheels.js";

export interface FeatureSettings {
  /** Count products in carts and orders. Defaults to true. */
  productStats?: boolean;
  /** Ask how likely the visitor is to buy. Defaults to true. */
  purchaseLikelihood?: boolean;
}

/** The `partner` part of an Insider account. The names are Insider's own. */
export interface PartnerSettings {
  /** Milliseconds to wait before the tag starts. */
  apiDelay?: number;
  /** When a single-page site starts the tag again. Defaults to each new address. */
  apiInitConditions?: RestartConditions;
  /** Address for product statistics. */
  aau?: string;
  /** The edges of the window in percent where a visitor leaves. */
  bns?: { l?: number; r?: number };
  canApiInitOnIframe?: boolean;
  /** Send no user event after a failed profile request. */
  cuebs?: boolean;
  /** Collect the shop data. Sales are logged after the hit when this is off. */
  dataCollectStatus?: boolean;
  /** Hours for which an exit-intent campaign waits before it shows again. */
  ecgd?: number;
  /** Credit every order of a newsletter reader to the newsletter. */
  ecvt?: boolean;
  /** Wait for the profile and the campaign history before campaigns show. */
  euscfs?: boolean | number;
  /** Passed on with every form. Defaults to true. */
  cud?: boolean;
  /** Milliseconds before the tag starts again on a computer. */
  desktopSinglePageApiDelay?: number;
  /** Start again for each page of a single-page site, on computers. */
  desktopSinglePageStatus?: boolean;
  /** Contacts confirm their email address. */
  doie?: boolean;
  /** Pass 1, the default, to also send the boxes that the visitor left unchecked. */
  est?: number;
  /** Style rules that the account adds to every page. */
  fs?: string;
  gaV2Active?: boolean;
  /** Hide campaigns that change the page from Google's Lighthouse. */
  gbe?: boolean;
  hde?: boolean;
  /** Do not wait until the document is ready. */
  initBeforeDocReady?: boolean;
  /** Start with the `init` command of `window.InsiderQueue`. */
  inioa?: boolean;
  /** Address for logs. */
  lau?: string;
  /** Send the products of listing pages. */
  lpvpucds?: boolean;
  /** Milliseconds before the tag starts again on a phone or tablet. */
  mobileSinglePageApiDelay?: number;
  /** Start again for each page of a single-page site, on phones and tablets. */
  mobileSinglePageStatus?: boolean;
  /** Share data between the account's sites. */
  multiDomainStorageSupport?: boolean;
  multiDomains?: string[];
  /** The numeric partner ID. */
  pId: number;
  /** The partner name, as in `https://<name>.api.useinsider.com`. */
  pName: string;
  rmuns?: { enabled: boolean; key: string };
  sentinelEnabled?: boolean;
  shownCampLimit?: { maxCount: number; status: boolean; timeSpan: number };
  siteUrl: string;
  /** Match visitors with known profiles. */
  unification?: boolean;
  userEventFirstSendDelay?: number;
  /** Keep data on Insider's domain, in a hidden page. */
  we?: boolean;
  /** The element that receives the hidden page. */
  ws?: string;
}

export interface UserAttribute {
  attributeName: string;
  /** For example String, Number, Boolean, Date, Url, Strings or Numbers. */
  attributeType: string;
  /** Replaces the code that the account stores as `attributeJs`. */
  read: () => Value;
}

export interface PredictiveSettings {
  customProductAttributes?: UserAttribute[];
  customUserAttributes?: UserAttribute[];
  /** Page views that count as events of the visitor's profile. */
  eventCollectionStatus?: Partial<
    Record<
      | "cartPage"
      | "categoryPage"
      | "homePage"
      | "otherPage"
      | "productPage"
      | "purchasePage"
      | "registerPage"
      | "wlp",
      boolean
    >
  >;
  /** The keys that this account uses in the answer of the segment service. */
  hashedPredictiveKeys?: Record<string, Value>;
  hitAPIExtraPayloadActive?: boolean;
  isExcludeVariantEnabled?: boolean;
  optionalSegmentList?: string[];
}

export interface CustomSegment {
  /** When the segment ends, in seconds since 1970. */
  ade: number;
  id: number;
  si?: RuleIds;
}
export interface RuleIds {
  /** IDs of rules about the visitor. */
  s?: (number | string)[];
  /** IDs of rules about the page. */
  t?: (number | string)[];
}
export interface AnalyticsSettings {
  customTrackerName?: string;
  customTrackerNameIsActive?: boolean;
  gaDataLayerIsActive?: boolean;
  gaDataLayerSettings?: {
    eventAction?: string;
    eventCategory?: string;
    eventLabel?: string;
    eventName?: string;
    eventValue?: string;
  };
  gaNonInteraction?: boolean;
  sendEventOnPurchase?: boolean;
}
export interface CurrencyFormat {
  alignment?: string;
  decimalSeparator?: string;
  symbol?: string;
  thousandSeparator?: string;
  value: string;
}
export interface MiscSettings {
  analyticsSettings?: AnalyticsSettings;
  campaignLanguageTranslations?: Record<string, Fields>;
  /** Replaces the code that chooses between singular and plural. */
  campaignLanguagesRules?: Record<string, ((count: number) => boolean)[]>;
  currencyRates?: Record<string, Record<string, number>>;
  currencySettings?: CurrencyFormat[];
  customSegments?: CustomSegment[];
  generateProductIdVersion?: number;
  /** Links to products name the search campaign that found them. */
  iepa?: boolean;
  /** Keep the products of an order for half an hour only. */
  ppce?: boolean;
  preferredCurrency?: string;
  priceDecimalSettings?: {
    currency: string;
    decimalSeparator: string;
    thousandSeparator: string;
  }[];
  /** The account's ID at Insider's recommendation service. */
  rcid?: string;
}

export interface CampaignRule {
  isRelational?: boolean;
  relationalRule?: string;
  /** Replaces the code that the account stores for this rule. */
  test: (detail: { builderId?: number }) => boolean;
}
export interface SliderImage extends Fields {
  href?: string;
  src?: string;
}
/** How campaigns change the pictures of the shop's slider. */
export interface SliderRules {
  change: (image: SliderImage, index: number) => void;
  images: () => SliderImage[];
}
export interface InsiderRules {
  campaign?: Record<string, CampaignRule>;
  slider?: SliderRules;
  system?: Partial<SystemRules>;
}

/** How the browser asks for permission to send notifications. */
export interface PushSettings {
  VAPIDPublicKey?: string;
  nativeOptInCookieSettings?: Fields;
  nativeOptInIsActive?: boolean;
  nativeOptInSDKCustomPath?: string;
  optInDelay?: number;
  optInIsActive?: boolean;
  optInTemplates?: { campaigns?: Fields[]; status: boolean };
  /** The picture of the last visited product if there is none. */
  webPushDefaultImage?: string;
}

/** The campaigns of an account by the part of Insider that shows them. */
export interface CampaignLists {
  architect?: CampaignSettings[];
  architectWeb?: CampaignSettings[];
  bannerManagement?: CampaignSettings[];
  /** Campaigns of the page editor. */
  custom?: CampaignSettings[];
  designEditor?: CampaignSettings[];
  /** Campaigns with a template. */
  info?: CampaignSettings[];
  messagingSuite?: CampaignSettings[];
  notificationCenter?: CampaignSettings[];
  webPush?: CampaignSettings[];
}

/** Insider's search, which it calls Eureka. */
export interface EurekaSettings {
  /** The token that Insider's file sends to the search as `x-auth-token`. */
  authToken?: string;
}

export interface CoreSettings {
  /**
   * How campaign logs reach Google Analytics. "classic" always copies them. "v2" needs
   * `partner.gaV2Active` and keeps them until the page's Google tag is there.
   */
  analytics?: "classic" | "v2";
  campaignBuilders?: Record<string, CampaignBuilder>;
  campaigns?: CampaignLists;
  /** Insider's search. Leave it out for an account without search. */
  eureka?: EurekaSettings;
  /** Requests that Insider leaves out of the file of some accounts. */
  features?: FeatureSettings;
  /** How forms read phone numbers. The default checks their length only. */
  phoneNumbers?: Partial<PhoneNumbers>;
  /** When Insider generated the account file, in seconds since 1970. */
  generateTime?: number;
  misc?: MiscSettings;
  partner: PartnerSettings;
  predictive?: PredictiveSettings;
  rules?: InsiderRules;
  /** Code that the account runs on every page. */
  siteCode?: () => void;
  /** The names of the conditions that the campaigns use. */
  targetingModules?: { segment?: string; trigger?: string };
  /** `false` for an account without web push. */
  webPush?: PushSettings | false;
  /** Replaces `window.spApi.wheelOfFortuneConfig`. */
  wheel?: WheelSettings;
}

/** Fill in what an account leaves out. */
export const complete = ({
  campaignBuilders = {},
  campaigns = {},
  eureka,
  analytics = "classic",
  features = {},
  generateTime = 0,
  misc = {},
  partner,
  phoneNumbers = {},
  predictive = {},
  rules = {},
  siteCode,
  targetingModules = {},
  webPush = {},
  wheel,
}: CoreSettings) => ({
  analytics,
  campaignBuilders,
  campaigns: {
    architect: [],
    architectWeb: [],
    bannerManagement: [],
    custom: [],
    designEditor: [],
    info: [],
    messagingSuite: [],
    notificationCenter: [],
    webPush: [],
    ...campaigns,
  } satisfies CampaignLists,
  eureka: { authToken: undefined, ...eureka } satisfies {
    authToken: string | undefined;
  },
  features: {
    productStats: true,
    purchaseLikelihood: true,
    ...features,
  } satisfies FeatureSettings,
  generateTime,
  /** Without the option, the tag does not credit products to searches. */
  hasSearch: eureka !== undefined,
  misc: {
    analyticsSettings: {},
    campaignLanguageTranslations: {},
    campaignLanguagesRules: {},
    currencyRates: {},
    currencySettings: [],
    customSegments: [],
    generateProductIdVersion: 1,
    ppce: true,
    preferredCurrency: "USD",
    priceDecimalSettings: [],
    ...misc,
  } satisfies MiscSettings,
  partner: {
    apiDelay: 0,
    bns: { l: 25, r: 25 },
    cud: true,
    dataCollectStatus: true,
    doie: false,
    ecgd: 168,
    est: 1,
    multiDomainStorageSupport: false,
    multiDomains: [],
    sentinelEnabled: true,
    shownCampLimit: { maxCount: 1, status: false, timeSpan: 1 },
    unification: true,
    userEventFirstSendDelay: 0,
    we: false,
    ws: "body",
    ...partner,
  } satisfies PartnerSettings,
  phoneNumbers: { ...basicPhoneNumbers, ...phoneNumbers },
  predictive: {
    customProductAttributes: [],
    customUserAttributes: [],
    eventCollectionStatus: {
      cartPage: true,
      categoryPage: true,
      homePage: true,
      otherPage: true,
      productPage: true,
      purchasePage: true,
    },
    hashedPredictiveKeys: {},
    hitAPIExtraPayloadActive: false,
    isExcludeVariantEnabled: false,
    optionalSegmentList: [],
    ...predictive,
  } satisfies PredictiveSettings,
  rules: {
    campaign: {},
    slider: undefined,
    system: {},
    ...rules,
  } satisfies { [Name in keyof InsiderRules]: InsiderRules[Name] | undefined },
  sendsPushes: webPush !== false,
  siteCode,
  targetingModules: { segment: "", trigger: "", ...targetingModules },
  webPush: {
    VAPIDPublicKey: "",
    nativeOptInCookieSettings: {},
    nativeOptInIsActive: false,
    nativeOptInSDKCustomPath: "/insider-sw-sdk.js",
    optInDelay: 0,
    optInIsActive: false,
    optInTemplates: { campaigns: [], status: false },
    webPushDefaultImage: "",
    ...webPush,
  } satisfies PushSettings,
  wheel,
});
export type Settings = ReturnType<typeof complete>;
