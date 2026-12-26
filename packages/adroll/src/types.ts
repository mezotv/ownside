import type { Fields, Value } from "@ownside/core/values";

/** True or false for every partner, or one decision for each partner. Null is undecided. */
export type Permission = boolean | null | Record<string, boolean>;

/** The part of AdRoll's consent record that the pixel reads. */
export interface ConsentRecord {
  /** AdRoll's own consent string. */
  arconsent?: string | null;
  banner?: string | null;
  /** Domain for first-party cookies, such as "example.com". */
  etld?: string | null;
  /** IAB TCF v2 consent string. */
  euconsent?: string | null;
  /** The decoded TCF string, as AdRoll's server returns it. */
  eucookie?: Fields | null;
  /** IAB GPP string. */
  gppconsent?: string | null;
  ipgeo?: { country_code?: string; region_name?: string } | null;
  isipv6?: boolean;
  max_vendor_id?: number;
  /** AdRoll's names of its advertising partners. */
  networks?: string[];
}
export interface ConsentDecision {
  advertiserCountry?: string;
  allowed: Permission;
  data?: ConsentRecord;
  /** AdRoll's experiments for this visitor. */
  experiments?: string[];
  /** Show AdRoll's banner although the record does not ask for it. */
  showBanner?: boolean;
  gdpr?: boolean;
  visitorCountry?: string;
}

export interface Product {
  category?: string;
  price?: number | string;
  product_group?: string | null;
  product_id: number | string;
  quantity?: number;
  [key: string]: Value;
}
export interface EventAttributes extends Fields {
  /** Order value. */
  conversion_value?: number | string;
  currency?: string;
  products?: Product[];
  /** Audience to add the visitor to. */
  segment_name?: string;
}
export interface IdentityAttributes extends Fields {
  email?: string;
  userId?: string;
}

/** Where a product rule reads a value: an element, or a group of the rule's pattern. */
export interface ElementSource {
  /** An attribute name, or "text". */
  attribute: string;
  path: string;
  regular_expression?: string;
  regular_expression_replace?: string;
  scheme: "html";
}
/** AdRoll's `adroll_rollcrawl_opts`, which find the product of a page without attributes. */
export interface ProductRules {
  blacklist_regexp?: string;
  product_group_group?: ElementSource | number | string;
  product_group_regexp?: string;
  regexp?: string;
  regexp_group?: ElementSource | number | string;
}

/** One rule of `adroll_form_fields`. */
export interface FormFieldRule {
  /** Truthy when the visitor's address may be used for matching. */
  auth?: number | boolean;
  /** The element that records permission to contact, for the type ":contact". */
  sel?: string;
  /** What the field holds, such as "email" or "first_name". "submit" marks a button. */
  type?: string;
}
export type FormProvider = "HUBSPOT" | "MAILCHIMP" | "MARKETO";
export interface FormOptions {
  /** Rules by CSS selector. */
  fields?: Record<string, FormFieldRule>;
  /** Read known forms of these providers. The value says whether consent to contact is implied. */
  providers?: Partial<Record<FormProvider, { marketingConsent: boolean }>>;
  /** Selector of the element whose forms may be read. */
  scope: string;
}

export interface InteractionRecorder {
  projectId: string;
  /** Pass each payload of Microsoft Clarity here. */
  upload: (payload: string) => void;
}

export interface AdrollSettings {
  /** Consent and geography of this visitor, if your server or consent platform knows them. */
  consentDecision?: ConsentDecision;
  /**
   * Base address of a proxy for `https://d.adroll.com` on your site. The pixel asks it for
   * `/consent/check/…` and reads the answer as data.
   */
  consentServer?: string;
  /** Request a match image for each of these partner codes, such as "g" or "index". */
  cookieMatch?: string[];
  /** Let AdRoll use email addresses across devices. Defaults to false. */
  crossDevice?: boolean;
  /** Read an email address from forms inside this element when the visitor submits them. */
  emailCapture?: { scope: string };
  forms?: FormOptions;
  /** Other advertisers that also receive hashed email addresses. */
  includedAdvertisers?: string[];
  /** Start an interaction recorder and return a function that stops it. */
  interactions?: (recorder: InteractionRecorder) => () => void;
  /**
   * Show AdRoll's consent banner when the answer of `consentServer` asks for it. The
   * choice goes back through the same server. On by default in `installAdroll()`.
   */
  consentBanner?: boolean;
  /** Called when the consent answer asks for a banner or leaves the decision open. */
  onConsentNeeded?: (decision: ConsentDecision) => void;
  /** Send the page's HTML once a day, for the category that AdRoll assigned. */
  pageContent?: { category: string; scope: string };
  productRules?: ProductRules;
  /** Name of the integration that placed the pixel. */
  tagSource?: string;
  /** Resolve a partner ID. The address is the one that AdRoll's pixel loads as a script. */
  thirdPartyId?: (address: string) => Promise<string | null>;
}

export type DynamicCallback = (
  event: string,
  attributes: Fields | null,
  headers: Record<string, string>
) => void;
export type IdentifyCallback = (
  attributes: IdentityAttributes,
  source?: string
) => void;
export type TrackCallback = (event: string, attributes: Fields | null) => void;

export type AdrollCommand =
  | "get_cookie"
  | "identify"
  | "identify_email"
  | "setProperties"
  | "track";
export type AdrollArguments = readonly (Value | ((id: string) => void))[];
export type AdrollQueueEntry = readonly [string, AdrollArguments];
/** `window.adroll`. */
export interface AdrollQueue extends Array<AdrollQueueEntry> {
  f?: string[];
  get_cookie?: (callback: (id: string) => void, name?: string) => void;
  identify?: (attributes: IdentityAttributes, source?: string) => void;
  identify_email?: (email: string) => void;
  setProperties?: (attributes: Fields) => void;
  track?: (event: string, attributes?: EventAttributes) => void;
}

/** The state of the consent banner on this page. */
export interface BannerState {
  consentParams: Record<string, number | string> | null;
  languageCode: string | null;
  ready: boolean | null;
  /** The banner is open, or only its icon shows. */
  state: "banner" | "icon" | null;
}

/** Page globals that configure the pixel or report its state. */
export interface AdrollGlobals {
  __adroll_consent?: Permission;
  __adroll_consent_adv_country?: string;
  __adroll_consent_banner?: BannerState;
  __adroll_consent_data?: ConsentRecord | null;
  __adroll_consent_gpp?: Fields;
  __adroll_consent_is_gdpr?: boolean;
  /** Language of the banner, such as "de". */
  __adroll_consent_locale?: string;
  __adroll_consent_user_country?: string;
  __adroll_data_suspended?: boolean;
  __adroll_v1_to_v2_shim?: boolean;
  _adroll_email?: string;
  adct?: string;
  adroll_a_id?: string;
  adroll_ad_container_version?: string;
  adroll_ad_destination_url?: string;
  adroll_ad_destination_url_signature?: string;
  adroll_ad_filename?: string;
  adroll_ad_payload?: string;
  adroll_c_macro?: string;
  adroll_conversion_value?: number | string | null;
  adroll_conversion_value_in_dollars?: number | string | null;
  adroll_cpm_macro?: string;
  adroll_currency?: string | null;
  adroll_custom_data?: Fields;
  adroll_debug_string?: string;
  adroll_email?: string;
  adroll_exp_list?: string[];
  adroll_ext_network?: string;
  adroll_fpconsent?: boolean;
  adroll_height?: number | string;
  adroll_insertion_id?: string;
  adroll_m?: string;
  adroll_m_type?: string;
  adroll_p?: string;
  adroll_page_properties?: Fields;
  adroll_rtb_dict?: Fields | string;
  adroll_rule_type?: string;
  adroll_s_id?: string;
  adroll_seg_eid?: string;
  adroll_segments?: string;
  adroll_shop_id?: string;
  adroll_sid?: string;
  adroll_subnetwork?: string;
  adroll_tag_source?: string;
  adroll_tpc?: string;
  adroll_u?: string;
  adroll_url_macro?: string;
  adroll_user_identifier?: string;
  adroll_version?: string;
  adroll_width?: number | string;
  adroll_win_notif?: string;
  dataLayer?: { push: (entry: Fields) => void };
}
