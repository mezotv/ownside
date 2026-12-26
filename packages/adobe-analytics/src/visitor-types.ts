import type { Fields, Value } from "@ownside/core/values";

import type { Permissions } from "./opt-in.js";

export interface CustomerId {
  authState?: number;
  hashType?: string;
  id?: string;
}
export type CustomerIds = Record<string, CustomerId>;
/** What a page passes to setCustomerIDs(): a full record or only the ID. */
export type CustomerInput = Record<
  string,
  (CustomerId & { dataSource?: string }) | string
>;
export interface AllCustomerIds {
  dataSources: CustomerIds;
  nameSpaces: CustomerIds;
}

export interface VisitorValues {
  MCAAMB?: string;
  MCAAMLH?: number | string;
  MCAID?: string;
  MCMID?: string;
  MCOPTOUT?: boolean;
}
export type VisitorField = keyof VisitorValues;
export type TextListener = (value: string) => void;
/** Older pages pass a context and a method. */
export type Listener<Item> =
  | ((value: Item) => void)
  | [object, (value: Item) => void];

export interface SyncResult extends Fields {
  ibs?: Value;
  subdomain?: string;
}
export interface ServiceResponse extends Fields {
  d_blob?: string;
  d_mid?: string;
  d_optout?: Value;
  d_region?: Value;
  id?: string;
  mid?: string;
}
export interface UrlDestination {
  hideReferrer?: boolean;
  message?: string;
  url?: string;
}
export interface PublishResult {
  error?: string;
  message?: string;
}
export interface PublishRequest {
  callback?: (result: PublishResult) => void;
  subdomain: string;
  urlDestinations: UrlDestination[];
}

/** Options of Visitor.getInstance(), in the ID service's own names. */
export interface VisitorConfig {
  audienceManagerServer?: string;
  audienceManagerServerSecure?: string;
  cookieDomain?: string;
  cookieLifetime?: number | string;
  disableIdSyncs?: boolean;
  disableThirdPartyCalls?: boolean;
  disableThirdPartyCookies?: boolean;
  discardTrackingServerECID?: boolean;
  doesOptInApply?: boolean | (() => boolean);
  idSyncAfterIDCallResult?: (result: SyncResult) => void;
  idSyncAttachIframeOnWindowLoad?: boolean;
  idSyncContainerID?: number | string;
  idSyncDisable3rdPartySyncing?: boolean;
  idSyncDisableSyncs?: boolean;
  idSyncIDCallResult?: (result: SyncResult) => void;
  idSyncSSLUseAkamai?: boolean;
  isCoopSafe?: boolean;
  isIabContext?: boolean | (() => boolean);
  isOptInStorageEnabled?: boolean;
  loadSSL?: boolean;
  loadTimeout?: number;
  marketingCloudServer?: string;
  marketingCloudServerSecure?: string;
  optInCookieDomain?: string;
  optInStorageExpiry?: number;
  overwriteCrossDomainMCIDAndAID?: boolean;
  preOptInApprovals?: Permissions | string;
  previousPermissions?: Permissions | string;
  resetBeforeVersion?: string;
  sameSiteCookie?: "Lax" | "None" | "Strict";
  sdidParamExpiry?: number;
  secureCookie?: boolean;
  serverState?: string | Fields;
  trackingServer?: string;
  trackingServerSecure?: string;
  useLocalStorage?: boolean;
  whitelistIframeDomains?: string | string[];
  whitelistParentDomain?: string;
}

/** The ID service. Methods keep the names of Adobe's library. */
export interface Visitor extends VisitorConfig {
  _c: string;
  AAMIDCallTimedOut: () => boolean | null;
  AnalyticsIDCallTimedOut: () => boolean | null;
  appendSupplementalDataIDTo: (address: string, id?: string) => string;
  appendVisitorIDsTo: (address: string) => string;
  cookieName: string;
  getAnalyticsVisitorID: (
    callback?: Listener<string> | null,
    force?: boolean
  ) => string;
  getAudienceManagerBlob: Visitor["getAnalyticsVisitorID"];
  /** The region of the nearest data center. */
  getAudienceManagerLocationHint: (
    callback?: Listener<number | string> | null,
    force?: boolean
  ) => number | string;
  getCustomerIDs: () => CustomerIds;
  getLocationHint: Visitor["getAudienceManagerLocationHint"];
  getMarketingCloudVisitorID: Visitor["getAnalyticsVisitorID"];
  getOptOut: (
    callback?: Listener<string> | null,
    force?: boolean
  ) => string | null;
  getSupplementalDataID: (consumer: string, keep?: boolean) => string;
  getVisitorValues: (
    callback: (values: VisitorValues) => void,
    names?: VisitorField[]
  ) => void;
  idSyncByDataSource: (config: {
    dpid: string;
    dpuuid: string;
    minutesToLive?: number;
  }) => string | undefined;
  idSyncByURL: (config: {
    dpid: string;
    dpuuid?: string;
    minutesToLive?: number;
    url: string;
  }) => string | undefined;
  idSyncGetOnPageSyncInfo: () => string | undefined;
  init: () => void;
  isAllowed: () => boolean;
  isClientSideMarketingCloudVisitorID: () => boolean | null;
  isOptedOut: (
    callback?: Listener<boolean> | null,
    type?: string | null,
    force?: boolean
  ) => boolean | null;
  marketingCloudOrgID: string;
  MCIDCallTimedOut: () => boolean | null;
  onReceiveEcid: (callback: TextListener) => void;
  publishDestinations: (
    request: PublishRequest | string,
    messages?: string[],
    callback?: (result: PublishResult) => void
  ) => void;
  resetState: (state?: string | Fields) => void;
  sessionCookieName: string;
  setAnalyticsVisitorID: (id: string) => void;
  setAsCoopSafe: () => void;
  setAsCoopUnsafe: () => void;
  setCustomerIDs: (
    ids: CustomerInput,
    hashType?: string
  ) => boolean | undefined;
  setMarketingCloudVisitorID: (id: string) => void;
  syncIdentity: (ids: CustomerInput, hashType?: string) => boolean | undefined;
  version: string;
}
export const globalOptOut = "global";
export const AuthState = { AUTHENTICATED: 1, LOGGED_OUT: 2, UNKNOWN: 0 };
