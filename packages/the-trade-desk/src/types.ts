import type { Fields } from "@ownside/core/values";

import type { UidKeys } from "./uid-operator.js";

/** Limited data use settings, such as `{ policies: ["LDU"], region: "US-CO" }`. */
export interface DataProcessingOption extends Fields {
  policies: string[];
  region: string;
}

/** Create UID2 or EUID tokens in the browser. One advertiser and pixel per page can use it. */
export interface UidConfig extends UidKeys {
  /** The UID operator. The default depends on the kind of key. */
  baseUrl?: string;
  /** Inputs to search for an email address, and the elements whose events start the search. */
  cssSelectors?: string[];
  /** Search again when the page adds elements. */
  detectDynamicNodes?: boolean;
  /** Which event on a matched element starts the search. */
  detectionEventType?: "click" | "onclick" | "onsubmit" | "submit";
  detectionSubject?: string[];
  email?: string;
  /** The base64 SHA-256 digest of the normalized address. */
  emailHash?: string;
  /** A phone number in E.164 form. */
  phone?: string;
  phoneHash?: string;
  type?: "EUID" | "UID2";
}

/** Fill an event parameter from the page. */
export interface DynamicParameter {
  /** The event parameter to fill. */
  evaluatedParameter: string;
  /** A global variable path, a function such as `shop.total()`, or the name of a form field. */
  parameterValue: string;
}

export interface TradeDeskInit {
  advertiserId?: number | string;
  dataProcessingOption?: DataProcessingOption | null;
  enableCookieSyncing?: boolean;
  enableDebug?: boolean;
  /** Google Tag Manager's template sets `JsSdkGtm`. No other value is accepted. */
  eventDataSource?: string;
  eventDataSourceVersion?: string;
  /** Read the Google Analytics client and session IDs of this measurement ID. */
  ga4MeasurementId?: string;
  merchantId?: number | string;
  pixelIds?: string | string[];
  /** The page address to report. The default is the address of the top page. */
  referrerUrl?: string;
  rootUrl?: string;
  uidConfig?: UidConfig;
}

/** An event with the parameters that The Trade Desk documents, plus your own. */
export interface TradeDeskEvent extends Fields {
  adv?: number | string;
  advertiserId?: number | string;
  currency?: string;
  data_processing_option?: DataProcessingOption | null;
  event_name?: string;
  items?: Fields[];
  merchant_id?: number | string;
  merchantId?: number | string;
  order_id?: string;
  pixel_id?: string;
  pixel_ids?: string | string[];
  pixelIds?: string | string[];
  privacy_settings?: Fields[];
  referrer_url?: string;
  value?: number | string;
}

export type EventMethod = "event" | "optout";
export type TradeDeskCommand =
  | [method: "init", options: TradeDeskInit]
  | [method: EventMethod, params: TradeDeskEvent];

export interface PixelConfig {
  advertiserId: number | string | undefined;
  dataProcessingOption: DataProcessingOption | null;
  dynamicParams: Map<string, DynamicParameter[]>;
  enableCookieSyncing: boolean;
  enableDebug: boolean;
  eventDataSource: string | undefined;
  eventDataSourceVersion: string;
  ga4MeasurementId: string | undefined;
  /** Whether The Trade Desk's frame has loaded, or two seconds have passed. */
  initComplete: boolean;
  merchantId: number | string | undefined;
  pixelIds: string[] | undefined;
  referrerUrl: string | undefined;
  rootUrl: string;
  uidConfig: UidConfig | undefined;
}
