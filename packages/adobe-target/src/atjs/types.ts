import type { Fields, Value } from "@ownside/core/values";

import type { OfferScript } from "../runtime.js";

/** An element, or a selector that can hold the visual editor's `:eq(n)`. */
export type Selection = string | Element;

/** One change to the page, as the delivery API describes it. */
export interface OfferAction {
  content?: Value;
  cssSelector?: string | undefined;
  /** Marks the elements that already show this offer. */
  key?: string | boolean | undefined;
  page?: boolean | undefined;
  selector?: Selection | undefined;
  type?: string;
}
export interface OfferMetric {
  eventToken?: string | undefined;
  name?: string | undefined;
  selector?: Selection | undefined;
  type?: string;
}
export interface OfferOption {
  content?: Value | OfferAction[];
  eventToken?: string | undefined;
  responseTokens?: Fields | undefined;
  type?: string;
}
/** What the page tells Target about a request, a view or a notification. */
export interface RequestDetails {
  order?: Fields | undefined;
  parameters?: Fields | undefined;
  product?: Fields | undefined;
  profileParameters?: Fields | undefined;
}
/** The answer for the page load, one mbox or one view. */
export interface OfferItem extends RequestDetails {
  analytics?: Fields | undefined;
  impressionId?: string | undefined;
  index?: number | undefined;
  metrics?: OfferMetric[] | undefined;
  name?: string | undefined;
  options?: OfferOption[] | undefined;
  page?: boolean | undefined;
  state?: string | undefined;
  trace?: Fields | undefined;
}
export interface DeliveryResponse {
  decisioningMethod?: string;
  execute?: { mboxes?: OfferItem[]; pageLoad?: OfferItem };
  id?: { tntId?: string };
  meta?: Fields;
  notifications?: { id?: string; trace?: Fields }[];
  prefetch?: {
    mboxes?: OfferItem[];
    metrics?: OfferMetric[];
    pageLoad?: OfferItem;
    views?: OfferItem[];
  };
  remoteMboxes?: Value;
  remoteViews?: Value;
}

export interface RequestItem extends RequestDetails {
  address?: Fields;
  index?: number;
  name?: string;
}
export interface Analytics extends Fields {
  logging?: string | undefined;
  supplementalDataId?: string | undefined;
  trackingServer?: string | undefined;
  trackingServerSecure?: string | undefined;
}
/** The parts of a delivery request that a page can fill in. */
export interface DeliveryRequest {
  context?: Fields;
  execute?: { mboxes?: RequestItem[]; pageLoad?: RequestItem } | undefined;
  experienceCloud?: {
    analytics?: Analytics | undefined;
    audienceManager?: Fields | undefined;
  };
  id?: Fields;
  impressionId?: string;
  notifications?: Fields[];
  prefetch?: { mboxes?: RequestItem[]; views?: RequestItem[] } | undefined;
  preview?: Fields;
  property?: Fields;
  qaMode?: Fields;
  trace?: Fields;
}

/** An offer in the older form that `getOffer` returns and `applyOffer` takes. */
export interface LegacyOffer {
  action: string;
  attribute?: string | undefined;
  clickTrackId?: string | undefined;
  content?: Value;
  cssSelector?: string | undefined;
  from?: Value;
  selector?: Selection | undefined;
  style?: Value;
  to?: Value;
  url?: Value;
  value?: Value;
}

/** Parameters from another service, collected before each request. */
export interface DataProvider {
  name: string;
  provider: (
    done: (error: Error | string | null, params?: Fields) => void
  ) => void;
  /** Milliseconds to wait. Defaults to 2000. */
  timeout?: number;
  version: string;
}

export interface TargetSettings {
  /** Ask the browser for its full version and device model. */
  allowHighEntropyClientHints?: boolean;
  /** Where Analytics data for the activity goes. Defaults to "server_side". */
  analyticsLogging?: string;
  bodyHiddenStyle?: string;
  bodyHidingEnabled?: boolean;
  clientCode?: string;
  /** Defaults to the last two or three labels of the host name. */
  cookieDomain?: string;
  crossDomain?: string;
  /** Goes to `onOfferScript` with each script of an offer. */
  cspScriptNonce?: string;
  cspStyleNonce?: string;
  defaultContentHiddenStyle?: string;
  /** Milliseconds that the visitor ID stays valid. */
  deviceIdLifetime?: number;
  enabled?: boolean;
  endpoint?: string;
  globalMboxName?: string;
  imsOrgId?: string;
  /** Parameters for every request. */
  mboxParams?: Fields;
  globalMboxParams?: Fields;
  /** Wait for `adobe.optIn` before the first request. */
  optinEnabled?: boolean;
  /** Send nothing for visitors who opted out through the ID service. */
  optoutEnabled?: boolean;
  /** Send later requests to the data center that answered the first one. */
  overrideMboxEdgeServer?: boolean;
  overrideMboxEdgeServerTimeout?: number;
  pageLoadEnabled?: boolean | undefined;
  /** Use https and secure cookies on every page. */
  secureOnly?: boolean;
  selectorsPollingTimeout?: number;
  serverDomain?: string;
  /** Offers that the server of the site already requested. */
  serverState?: { request?: DeliveryRequest; response?: DeliveryResponse };
  sessionIdLifetime?: number;
  supplementalDataIdParamTimeout?: number;
  telemetryEnabled?: boolean;
  timeout?: number;
  viewsEnabled?: boolean;
  visitorApiTimeout?: number;
}
/** The page's own `window.targetGlobalSettings`. */
export interface TargetGlobalSettings extends TargetSettings {
  dataProviders?: DataProvider[];
  /** @deprecated Use `pageLoadEnabled`. */
  globalMboxAutoCreate?: boolean;
}

export interface TargetVisitor {
  getCustomerIDs?: (namespaces: boolean) => Fields;
  getSupplementalDataID?: (consumer: string) => string;
  getVisitorValues?: (done: (values: Fields) => void, fields: string[]) => void;
  isAllowed?: () => boolean;
  trackingServer?: string;
  trackingServerSecure?: string;
}
interface TargetOptIn {
  Categories?: Record<string, string>;
  fetchPermissions: (done: () => void, always?: boolean) => void;
  isApproved: (category: string | undefined) => boolean;
}
type PageParams = () => string | string[] | Fields | null | undefined;
type Deprecated = (...details: Value[]) => void;

/** What Adobe's libraries and the page keep on the window. */
export interface TargetHost extends Window {
  ___target_traces?: TraceList;
  adobe?: { optIn?: TargetOptIn; target?: Partial<TargetApi> };
  mboxCreate?: Deprecated;
  mboxDefine?: Deprecated;
  mboxUpdate?: Deprecated;
  targetGlobalSettings?: TargetGlobalSettings;
  targetPageParams?: PageParams;
  targetPageParamsAll?: PageParams;
  Visitor?: {
    getInstance?: (
      orgId: string,
      options: { sdidParamExpiry: number }
    ) => TargetVisitor | null;
  };
}
export type TraceList = object[] & {
  clientTraces?: object[];
  serverTraces?: object[];
  settings?: object;
  version?: string;
};

export interface GetOfferOptions {
  error: (status: string, error: Error | string) => void;
  mbox: string;
  params?: Fields;
  success: (offer: LegacyOffer[]) => void;
  timeout?: number | undefined;
}
export interface GetOffersOptions {
  /** Joins this request with an Analytics hit. */
  consumerId?: string;
  /** Pass `false` for a request that belongs to the same page view. */
  page?: boolean;
  request: DeliveryRequest;
  timeout?: number | undefined;
}
export interface ApplyOfferOptions {
  mbox: string;
  offer: LegacyOffer[];
  selector?: Selection;
}
export interface ApplyOffersOptions {
  response: DeliveryResponse;
  selector?: Selection;
}
export interface SendNotificationsOptions {
  consumerId?: string;
  request: DeliveryRequest & { notifications: Fields[] };
}
export interface TrackEventOptions {
  error?: (status: string, error: Error | string) => void;
  mbox: string;
  params?: Fields;
  /** Cancel the default action of the event. */
  preventDefault?: boolean;
  /** Report the event when it happens on these elements. */
  selector?: Selection;
  success?: () => void;
  timeout?: number;
  type?: string;
}
export interface TriggerViewOptions {
  /** Pass `false` to render again without counting a visit. */
  page?: boolean;
}

/** The functions of `adobe.target`. */
export interface TargetApi {
  applyOffer: (options: ApplyOfferOptions) => void;
  applyOffers: (options: ApplyOffersOptions) => Promise<void>;
  event: Record<string, string>;
  getOffer: (options: GetOfferOptions) => void;
  getOffers: (
    options: GetOffersOptions
  ) => Promise<DeliveryResponse | undefined>;
  init?: () => void;
  /** @deprecated It only writes a warning. */
  registerExtension: Deprecated;
  sendNotifications: (options: SendNotificationsOptions) => void;
  trackEvent: (options: TrackEventOptions) => void;
  triggerView: (name: string, options?: TriggerViewOptions) => void;
  VERSION: string;
}

/** Code in an offer. It never runs unless the page handles it. */
export interface TargetScript extends OfferScript {
  /** `cspScriptNonce` of the settings. */
  nonce?: string;
}
export interface AtjsHooks {
  onOfferScript?: ((script: TargetScript) => Promise<void> | void) | undefined;
}
