export interface RedditIdentity {
  email?: string;
  phoneNumber?: string | number;
  externalId?: string | number;
  aaid?: string;
  idfa?: string;
  leadIds?: string | number | readonly (string | number)[];
}
export interface RedditInit extends RedditIdentity {
  disableFirstPartyCookies?: boolean;
  optOut?: boolean;
  dpm?: string | readonly string[];
  dpcc?: string;
  dprc?: string;
  integration?: string;
  partner?: string;
  partner_version?: string;
  useDecimalCurrencyValues?: boolean;
  debug?: boolean;
}
export interface RedditProduct {
  id?: string | number;
  itemGroupId?: string | number;
  name?: string;
  category?: string;
  quantity?: number | string;
  itemPrice?: number | string;
}
export interface RedditEvent extends RedditIdentity {
  itemCount?: number | string;
  currency?: string;
  value?: number | string;
  transactionId?: string | number;
  orderId?: string | number;
  customEventName?: string;
  products?: readonly RedditProduct[] | RedditProduct | string;
  conversionId?: string | number;
  triggerId?: string;
  partner_version?: string;
}
export type RedditEventName =
  | "PageVisit"
  | "ViewContent"
  | "Search"
  | "AddToCart"
  | "AddToWishlist"
  | "Purchase"
  | "Lead"
  | "SignUp"
  | "Custom";
export type RedditCommand =
  | ["init", string, RedditInit?]
  | ["track", string, RedditEvent?]
  | ["enableFirstPartyCookies" | "disableFirstPartyCookies"];
export interface Rdt {
  (...command: RedditCommand): void;
  callQueue?: RedditCommand[];
  sendEvent?: (...command: RedditCommand) => void;
  pixelId?: string;
  enableFirstPartyCookies?: boolean;
  uuid?: string;
  clickId?: string;
  debug?: boolean;
}
export type RedditRule = { event: RedditEventName; metadata?: RedditEvent } & (
  | { trigger: "click" | "submit"; selector: string }
  | { trigger: "url"; pathname: string }
);
export interface RedditOptions {
  consent?: boolean;
  matchingScope?: ParentNode;
  pageMetadata?: boolean;
  rules?: readonly RedditRule[];
}
export interface RedditPixelOptions extends RedditOptions, RedditInit {
  pixelId: string;
}
