export type StandardEvent =
  | "PageView"
  | "AddPaymentInfo"
  | "AddToCart"
  | "AddToWishlist"
  | "CompleteRegistration"
  | "Contact"
  | "CustomizeProduct"
  | "Donate"
  | "FindLocation"
  | "InitiateCheckout"
  | "Lead"
  | "Purchase"
  | "Schedule"
  | "Search"
  | "StartTrial"
  | "SubmitApplication"
  | "Subscribe"
  | "ViewContent";

type Field =
  | string
  | number
  | boolean
  | null
  | readonly Field[]
  | { readonly [key: string]: Field };
export interface EventData {
  [key: string]: Field | undefined;
  currency?: string;
  value?: number;
  content_ids?: readonly (string | number)[];
  content_name?: string;
  content_type?: "product" | "product_group";
  contents?: readonly {
    id: string | number;
    quantity?: number;
    item_price?: number;
  }[];
  num_items?: number;
}
export interface EventOptions {
  eventID?: string;
  event_id?: string;
}
export type StandardArguments =
  | [
      event: "Purchase",
      data: EventData & { currency: string; value: number },
      options?: EventOptions,
    ]
  | [
      event: Exclude<StandardEvent, "Purchase">,
      data?: EventData,
      options?: EventOptions,
    ];

export type UserData = Partial<
  Record<
    | "em"
    | "ph"
    | "fn"
    | "ln"
    | "db"
    | "ge"
    | "ct"
    | "st"
    | "zp"
    | "country"
    | "external_id",
    string | null | undefined
  >
>;
export interface DataProcessing {
  options: readonly string[];
  country?: number;
  state?: number;
}
export interface PixelState {
  id: string;
  agent: string | null;
  eventCount: number;
  userData: UserData;
  trackSingleOnly?: boolean;
  codeless?: string;
}
export interface MetaContext {
  url: string;
  referrer: string;
  inFrame: boolean;
  width: number;
  height: number;
}
export type ClickMatcher = (selector: string) => boolean;
export type MetaRule = {
  pixelId: string;
  event: string;
  data?: EventData;
} & (
  | { trigger: "click"; selector: string }
  | { trigger: "submit"; selector: string }
  | { trigger: "url"; pathname: string }
);

export interface MetaRuntime {
  observeSubmits?: (
    rules: readonly Extract<MetaRule, { trigger: "submit" }>[],
    callback: (rule: MetaRule) => void
  ) => () => void;
  observeClicks?: (onClick: (matches: ClickMatcher) => void) => () => void;
  context: () => MetaContext;
  /** The signal aborts when consent is revoked. Destroying the client lets accepted events finish. */
  deliver: (
    fields: URLSearchParams,
    keepalive?: boolean,
    signal?: AbortSignal
  ) => void;
  observePageHide?: (callback: () => void) => () => void;
  cookies?: () => { fbp?: string; fbc?: string };
  clearCookies?: () => void;
  observeNavigation?: (callback: () => void) => () => void;
}
export interface MetaOptions {
  matchingScopes?: ReadonlyMap<string, Element>;
  rules?: readonly MetaRule[];
  runtime?: MetaRuntime;
  consent?: "grant" | "revoke";
  firstPartyCookies?: boolean;
  disablePushState?: boolean;
  /** Send with requests that outlive the page, in place of images. */
  keepalive?: boolean;
}
export interface ClientOptions extends MetaOptions {
  pixelId: string;
  userData?: UserData;
  agent?: string;
  dataProcessingOptions?: DataProcessing;
}

export type Command =
  | [`report${string}`, EventData?, EventOptions?]
  | ["consent", "grant" | "revoke"]
  | ["dataProcessingOptions", readonly string[], number?, number?]
  | [
      "init" | "addPixelId",
      string | number,
      (UserData | null)?,
      { agent?: string }?,
    ]
  | [
      "set",
      (
        | "trackSingleOnly"
        | "firstPartyCookies"
        | "autoConfig"
        | "smartSetup"
        | "agent"
        | "codeless"
      ),
      boolean | string,
      string?,
    ]
  | ["setUserProperties", string, EventData]
  | ["track" | "trackCustom" | "send", string, EventData?, EventOptions?]
  | [
      "trackSingle" | "trackSingleCustom",
      string,
      string,
      EventData?,
      EventOptions?,
    ]
  | ["optIn" | "optOut", string, "FirstPartyCookies"];
