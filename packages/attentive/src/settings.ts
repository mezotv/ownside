import type { Fields } from "@ownside/core/values";

/**
 * The account settings that Attentive writes into `dtag.js` as `__attentive_cfg`.
 * Copy that JSON object. Members that only choose which script to load have no effect.
 */
export interface AttentiveSettings {
  /** Watch the page's own "add to cart" buttons. */
  bca?: boolean | string;
  /** Company ID. The join methods need it. */
  ceid?: string;
  /** Root domain that shares the visitor ID between its subdomains. */
  cxd?: string;
  /** `TRUE` repeats the field lookups every half second instead of slowing down. */
  dd?: string;
  /** Email tool that decides whether the visitor is already known. */
  esms?: string;
  /** `true` keeps the visitor ID for 13 months instead of six years. */
  gdpr?: boolean | string;
  ges?: string;
  iframeTitle?: string;
  klv?: boolean | string;
  lcses?: boolean | string;
  /** `1` blocks creatives, `2` loads them hidden. */
  lt?: string;
  /** `ACTIVE` replaces automatic product events with `__attentive.fireEvent()`. */
  mef?: string;
  mov?: string;
  nbes?: string;
  nbj?: string;
  oma?: string;
  os?: string;
  sdes?: string;
  sdj?: string;
  /** Prefer the SKU over the product ID on Shopify. */
  uss?: boolean | string;
  wpm?: boolean | string;
  /** Stacking order while the page is locked, while it scrolls, and at the start. */
  zd?: number | string;
  ze?: number | string;
  zi?: number | string;
}

interface CookieRule {
  key: string;
  value?: string;
}
type Report = (event: Fields) => Promise<void> | void;

/**
 * Rules and callbacks that Attentive keeps per account in `__attentive_client_cfg`.
 * They are code, so this package never downloads them. Pass the ones you use.
 */
export interface AttentiveSiteRules {
  /** `false` leaves the rest of the page visible to screen readers. */
  ada?: boolean;
  /** Close the creative with the Escape key. */
  ADA_COMPLIANT?: boolean;
  ANNOUNCE_ADA_POPUP?: boolean;
  ANON_ID_PARAMS?: () => string | undefined;
  BOUNCE_X_CUSTOMER?: boolean;
  BOUNCE_X_DESKTOP_CUSTOMER?: boolean;
  CONDITIONAL_Z_INDEX_MAP?: {
    shouldApplyZIndex?: boolean;
    zIndex?: number | string;
  };
  /** Cookies to send along when asking for a creative. */
  cook?: readonly string[];
  CUSTOM_CLOSE_EVENTS?: Report;
  CUSTOM_DEVICE_SIZE?: () => { height: number; width: number };
  CUSTOM_DISABLE_OPEN_CREATIVE?: () => boolean;
  CUSTOM_EMAIL_LEAD_EVENTS?: Report;
  CUSTOM_EXIT_INTENT_SCROLL_ELEMENT_SELECTOR?: string;
  CUSTOM_EXPAND_EVENTS?: Report;
  CUSTOM_IMPRESSION_EVENTS?: Report;
  CUSTOM_LEAD_EVENTS?: Report;
  CUSTOM_OPEN_EVENTS?: Report;
  CUSTOM_SHRINK_EVENTS?: Report;
  CUSTOM_SKIP_FOCUS?: boolean;
  /** Selector of the element that scrolls instead of the window. */
  CUSTOM_WINDOW_EVENTS?: string;
  DEBUG_PASSWORD?: () => string | undefined;
  DISABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK?: () => void;
  DISABLE_SCROLLING_CUSTOM_STYLING_WITH_SCROLL_LOCK?: () => void;
  DISABLE_SCROLLING_NO_STYLING?: boolean;
  /** Block creatives while this cookie exists, or has this value. */
  DISALLOWED_COOKIES?: CookieRule;
  DISALLOWED_PROPERTIES?: () => boolean;
  ENABLE_SCROLL_BLACKLIST_SITE?: boolean;
  ENABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK?: () => void;
  ENABLE_SCROLLING_CUSTOM_STYLING_WITH_SCROLL_LOCK?: () => void;
  ENABLE_SCROLLING_NO_STYLING?: boolean;
  /** Show creatives to visitors who arrive from an Attentive message. */
  ENABLE_SUBSCRIBER_CREATIVES?: boolean;
  GET_CREATIVE_FILTER_PARAM?: () => string | undefined;
  GET_EMAIL_CREATIVE_FILTER_PARAM?: () => boolean | string | undefined;
  IFRAME_CLASS?: (frame: HTMLIFrameElement) => boolean | undefined;
  ON_FETCH_CREATIVES?: (response: Response) => Promise<void> | void;
  /** Block creatives until all of these cookies exist. */
  REQUIRED_COOKIE?: readonly string[];
  SET_CREATIVE_FILTER_SESSION_COOKIE?: {
    cookieKey?: string;
    getCookieValue: () => string | undefined;
  };
  SET_GENERIC_COOKIE?: {
    cookieKey: string;
    cookiePersistTimeInSeconds: number;
    getCookieValue: () => string | undefined;
  };
  SHOULD_BLOCK_PWA_DISPLAY_MODE?: boolean;
  SHOULD_BLOCK_WITH_COOKIES?: boolean;
  SHOULD_DELAY_OVERLAY_CUSTOM?: (show: () => void) => void;
  SHOULD_DELAY_OVERLAY_THIRDPARTY?: {
    thirdPartyVariable: () => boolean;
    /** Milliseconds between two checks. Defaults to 1000. */
    timeout?: number;
  };
  TOP_BAR_CONTAINER_TARGET?: (creativeId: string) => Element | undefined;
}
