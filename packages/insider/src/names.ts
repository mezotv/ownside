/** Names under which Insider keeps data in the browser. */
export const NAMES = {
  activeTab: "ins-wp-active-tab",
  analyticsBackup: "ins-data-layer-backup",
  cartAmount: "total-cart-amount",
  cartProducts: "ins-cart-product-list",
  consent: "ins-consent",
  contact: "ins-contact-field",
  currency: "ins-current-currency",
  customAttributes: "insCustomAttributes",
  defaultAttributes: "ins-default-attributes",
  disableSentinel: "ins-disable-sentinel-errors",
  firstPageView: "ins-first-page-view",
  hitStatus: "ins-log-tracking-hit",
  landingPage: "ins-landingPage",
  lastOrder: "ins-last-order",
  lastPush: "ins-wp-last-clicked-push",
  leadId: "ins-lead-spuid",
  loggedIn: "ins-loggedinUser",
  loginPending: "ins-loginTransitionPending",
  optOut: "INSOPTOUT",
  pageLimit: "ins-on-page-campaign-limit",
  paidProducts: "paid-products",
  partnerName: "ins-partner-name",
  predictive: "predictiveData",
  productCategories: "prodCats",
  purchaseAsked: "ltp-result-request-sent",
  purchaseLikely: "ltp-result",
  purchaseReported: "thresholdLogSent",
  purchased: "userpaids",
  pushMigrated: "ins-wp-migrated-sdk",
  pushPermission: "insUserPermissionGranted",
  pushRequested: "ins-wp-request-sent",
  pushStorage: "ins-wp-storage",
  pushToken: "ins-wp-token",
  pushTokenDate: "ins-wp-token-create-date",
  pushUnified: "ins-wp-user-unification",
  pushWorker: "ins-wp-sw-version",
  remigrate: "unification-remigrate-key",
  salesforce: "ins-newsletter-salesforce",
  segments: "ins-user-segments",
  session: "ins-gaSSId",
  sessionSource: "ins-session-source",
  silentDenied: "ins-wp-silent-permission-denied",
  sms: "ins-sms",
  sourceUrl: "ins-sourceUrl",
  support: "ins-ls",
  temporaryProducts: "ins-temp-product-list",
  unifiedBy: "ins-unified-by",
  userDataHash: "unificationUserDataHash",
  userHash: "insUserInfoHash",
  userId: "spUID",
  userLocation: "userLocation",
  visits: "ins-userDateV",
  whatsApp: "ins-wa",
  wishlistAmount: "ins-total-wishlist-amount",
  wishlistProducts: "ins-wishlist-products",
} as const;

export const CAMPAIGN_PREFIX = "sp-camp-";
export const JOURNEY_PREFIX = "ins-journey-camp-";
export const NEWSLETTER_PREFIX = "ins-newsletter-camp-";
export const PUSH_PREFIX = "ins-wp-";
export const SMS_PREFIX = "ins-sms-";
export const WHATSAPP_PREFIX = "ins-wa-";

const campaignName = /sp-camp-[c0-9]+$/u;
// Without marketing or analytics consent, Insider may keep only these.
const essential = new Set<string>([
  NAMES.support,
  NAMES.cartProducts,
  NAMES.consent,
  NAMES.currency,
  NAMES.disableSentinel,
  NAMES.pageLimit,
  NAMES.cartAmount,
  NAMES.segments,
  "ins-trigger-events-cache",
  "ins-window-orientation",
]);

// Insider adds "ins-" when it stores a value, except for names that already have it.
const complete = new Set<string>([
  NAMES.currency,
  NAMES.disableSentinel,
  NAMES.hitStatus,
  NAMES.support,
  NAMES.temporaryProducts,
]);
/** The name that Insider uses in its messages. */
export const shortName = (name: string) =>
  name.startsWith(PUSH_PREFIX) || complete.has(name)
    ? name
    : name.replace(/^ins-/u, "");

export const isCampaignName = (name: string) => campaignName.test(name);
export const isEssential = (name: string) =>
  essential.has(name) || isCampaignName(name);
