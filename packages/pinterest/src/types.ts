export type PinterestEvent =
  | "pagevisit"
  | "viewcategory"
  | "search"
  | "addtocart"
  | "checkout"
  | "watchvideo"
  | "signup"
  | "lead"
  | "custom"
  | "externalmeasurement"
  | "addpaymentinfo"
  | "addtowishlist"
  | "initiatecheckout"
  | "subscribe"
  | "viewcontent"
  | "contact"
  | "schedule"
  | "findlocation"
  | "customizeproduct"
  | "submitapplication"
  | "starttrial";

export interface LineItem {
  product_name?: string;
  product_id?: string;
  product_category?: string;
  product_variant_id?: string;
  product_variant?: string;
  product_price?: number;
  product_quantity?: number;
  product_brand?: string;
  [key: string]: string | number | boolean | undefined;
}

type Identifier = string | readonly string[];
export type Value =
  | Identifier
  | number
  | boolean
  | null
  | readonly LineItem[]
  | undefined;

export type Fields = Record<string, Value>;

export interface PartnerData extends Fields {
  em?: Identifier;
  external_id?: Identifier;
  ph?: Identifier;
  fn?: Identifier;
  ln?: Identifier;
  ge?: Identifier;
  db?: Identifier;
  ct?: Identifier;
  st?: Identifier;
  zp?: Identifier;
  country?: Identifier;
  fp_cookie?: boolean;
  fp_localStorage?: boolean;
}

export interface EventData extends Fields {
  event_id?: string;
  eventID?: string;
  eid?: string;
  value?: number | string;
  currency?: string;
  order_id?: string;
  order_quantity?: number;
  promo_code?: string;
  search_query?: string;
  video_title?: string;
  lead_type?: string;
  property?: string;
  line_items?: readonly LineItem[];
  external_id?: Identifier;
}

export type ResultHandler = (ok: boolean, error?: string) => void;
export type Command =
  | ["load", string | number, PartnerData?]
  | ["set", PartnerData]
  | ["setconsent" | "setConsent", boolean | number | string]
  | ["page", Fields?]
  | [
      "track",
      string,
      EventData?,
      (ResultHandler | null)?,
      (string | number)?,
      Fields?,
    ]
  | ["md", (() => void)?];

export interface Pintrk {
  (...args: Command): void;
  version?: string;
  queue?: Command[];
  mh?: string;
  tagId?: string;
  partnerData?: Fields;
}

export interface PinterestRule {
  selector: string;
  trigger: "click" | "submit";
  event: PinterestEvent;
  data?: EventData;
}

export interface Settings {
  automaticMetadata?: boolean;
  matchingScope?: ParentNode;
  rules?: readonly PinterestRule[];
  consent?: boolean;
  isEU?: boolean;
  restrictedRegion?: boolean;
  clientHints?: boolean;
  /** Ask Pinterest for its IDs of this visitor. Defaults to true. */
  visitorIds?: boolean;
}

export interface PinterestOptions extends Settings {
  tagId: string | number;
  partnerData?: PartnerData;
}
