export type UetValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly UetValue[]
  | UetFields;
export interface UetFields {
  readonly [name: string]: UetValue;
}

/** Contact details for enhanced conversions. Plain values are hashed before sending. */
export interface UetContact {
  em?: string | undefined;
  email?: string | undefined;
  ph?: string | undefined;
  phone_number?: string | undefined;
}

export interface UetConsentFields {
  ad_storage?: "granted" | "denied";
  /** Milliseconds to hold the first events for a consent update, 10,000 at most. */
  wait_for_update?: number;
  source?: string;
}

/** The single-object event format of older UET snippets. */
export interface UetLegacyEvent {
  ea?: string;
  ec?: string;
  el?: string;
  ev?: string | number;
  gv?: string | number;
  gc?: string;
  prodid?: string | number | readonly (string | number)[];
  pagetype?: string;
  ecomm_prodid?: string | number | readonly (string | number)[];
  ecomm_pagetype?: string;
  rep?: string | number | boolean;
  pid?: UetContact;
}

export type UetCommand =
  | ["pageLoad"]
  | [UetLegacyEvent | readonly UetLegacyEvent[]]
  | ["event", string, object?]
  | ["set", object]
  | ["consent", "default" | "update", UetConsentFields]
  | ["config", "tcf", { enabled: boolean }];

/**
 * Account and region flags. The vendor delivers these in a per-tag script that
 * this package never loads, so copy them from your tag or omit them.
 */
export interface UetSignals {
  /** The visitor region requires a consent signal. */
  ec?: boolean;
  /** Ignore the page's consent signals and always deny ad storage. */
  sb?: boolean;
  /** Always require a consent signal, in every region. */
  bi?: boolean;
  /** Exempt this account from `ec`. */
  at?: boolean;
  /** Exempt this account from `ec` unless `ah` is set. */
  pt?: boolean;
  ah?: boolean;
  dt?: boolean;
  ea?: boolean;
  kc?: boolean;
}

/** What Clarity knows about itself. Its metadata command passes this to a function. */
export interface ClarityMetadata {
  projectId?: string;
}
/** Calls the Clarity tag. Pass the function from a Clarity client you installed. */
export type ClarityBridge = (
  command: string,
  ...args: (
    | string
    | boolean
    | UetFields
    | ((metadata?: ClarityMetadata) => void)
  )[]
) => void;

export interface UetSettings {
  /** UET tag ID. */
  ti?: string | number;
  tagId?: string | number;
  Ver?: string | number;
  advertiserId?: string | number;
  /** Tag manager label. */
  tm?: string;
  /** False disables every identifier cookie and its backup. */
  storeConvTrackCookies?: boolean;
  cookieDomain?: string;
  cookieFlags?: string;
  navTimingApi?: boolean;
  /** 0 is off. 1 or 2 reports rejected events to Microsoft. */
  errorBeaconLevel?: number;
  disableAutoPageView?: boolean;
  disableVisibilityEvents?: boolean;
  removeQueryFromUrls?: boolean;
  allRep?: boolean;
  /** A cookie whose value 1 stops all sending. */
  msDnsCookie?: string;
  disableUetVid?: boolean;
  /** A cookie holding your own user ID, sent as `uid`. */
  uidCookie?: string;
  gtmTagSource?: string;
  /** Contact details for the page load event. */
  pagePid?: UetContact;
  /** Read contact details from `window.enhanced_conversion_data`. */
  gtagPid?: boolean;
  enableAutoSpaTracking?: boolean;
  /** Detect Google consent mode and a TCF CMP where consent is required. */
  enableAutoConsent?: boolean;
  /** Skip consent detection, as tags without a Microsoft container do. */
  disableContainer?: boolean;
  /** Alternative text of the beacon images. */
  alt?: string;
  signals?: UetSignals;
  clarity?: ClarityBridge;
}
