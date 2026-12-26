export interface Content {
  content_id?: string;
  content_type?: string;
  content_name?: string;
  price?: number;
  quantity?: number;
  brand?: string;
  content_category?: string;
}
export interface Properties extends Content {
  [key: string]:
    | string
    | boolean
    | number
    | readonly Content[]
    | readonly string[]
    | undefined;
  value?: number;
  currency?: string;
  contents?: readonly Content[];
  content_ids?: readonly string[];
  search_string?: string;
  description?: string;
}
export interface Identity {
  email?: string;
  phone_number?: string;
  external_id?: string;
  first_name?: string;
  last_name?: string;
  city?: string;
  state?: string;
  country?: string;
  zip_code?: string;
}
export interface EventOptions {
  event_id?: string;
}
export type Consent = "grant" | "hold" | "revoke";
export type TikTokRule = {
  event: string;
  properties?: Properties;
} & (
  | { trigger: "click" | "submit"; selector: string }
  | { trigger: "url"; pathname: string }
);

export interface Options {
  rules?: readonly TikTokRule[];
  matchingScope?: Element;
  structuredData?: boolean;
  consent?: Consent;
  metadata?: boolean;
  clicks?: boolean;
  history?: boolean;
  cookies?: boolean;
}
export interface PixelOptions extends Options {
  pixelId: string;
}
export type Command =
  | ["track", string, Properties?, EventOptions?]
  | ["page", Properties?]
  | ["identify", Identity]
  | [
      | "enableCookie"
      | "disableCookie"
      | "holdConsent"
      | "revokeConsent"
      | "grantConsent",
    ]
  | ["ready", () => void];
