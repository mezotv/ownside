export type Language = "de" | "en" | "es" | "fr" | "it" | "nl" | "pt";

/** A name, a description and any number of examples. */
export type Term = string[];
export interface Terms {
  dataCategories: Term[];
  features: Term[];
  purposes: Term[];
  specialFeatures: Term[];
  specialPurposes: Term[];
}

/** What a company registered with the IAB. Numbers refer to entries of `Terms`. */
export interface Registration {
  address: string;
  contact: string;
  /** Longest storage time, or null for session storage. */
  cookieSeconds: number | null;
  dataCategories: number[];
  environments: string[];
  features: number[];
  id: number;
  /** Purposes for which the company claims a legitimate interest. */
  interests: number[];
  mechanisms: string[];
  purposes: number[];
  regions: string[];
  services: string[];
  specialFeatures: number[];
  specialPurposes: number[];
  transfers: boolean;
  /** The privacy notice and the legitimate interest claim, by language. */
  urls: Partial<Record<Language, string[]>>;
}
export interface Partner {
  iab?: Registration;
  id: number;
  /** AdRoll's code of the company. */
  key: string;
  name: string;
  policy?: string;
  requiredBy?: string;
  requires?: string[];
}

export interface Labels {
  /** Name and description of each registration detail. */
  details: Record<
    | "address"
    | "contact"
    | "environments"
    | "mechanisms"
    | "regions"
    | "services"
    | "transfers",
    [name: string, description: string]
  >;
  mechanisms: Record<string, string>;
  text: Record<
    | "allowAll"
    | "allowSelected"
    | "back"
    | "close"
    | "consent"
    | "cookieDuration"
    | "cookies"
    | "customize"
    | "dataCategories"
    | "days"
    | "declineAll"
    | "declineNote"
    | "details"
    | "examples"
    | "features"
    | "iabPartner"
    | "iabPartners"
    | "interest"
    | "interestClaim"
    | "intro"
    | "manage"
    | "otherPartner"
    | "otherPartners"
    | "partners"
    | "partnersLink"
    | "policy"
    | "privacyNotice"
    | "purposes"
    | "purposesConsent"
    | "purposesFeatures"
    | "purposesInterest"
    | "purposesNote"
    | "sessionStorage"
    | "settings"
    | "specialFeatures"
    | "specialPurposes"
    | "summary"
    | "title"
    | "trustCenter",
    string
  >;
}
