import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

export const release = "7.37.14";

/** One element an event listens to. */
export interface TargetSelector extends Fields {
  order_filter?: number;
  selector?: string;
  text_filter?: string;
}
export interface CustomEventTarget extends Fields {
  event?: "blur" | "change" | "click" | "hover" | "input" | "submit";
  selector?: TargetSelector;
}
/** An event that somebody defined in Appcues without code. */
export interface CustomEvent extends Fields {
  id?: string | null;
  name?: string;
  state?: string;
  targets?: CustomEventTarget[];
  urls?: string[];
}
export interface Integration extends Fields {
  isEnabled?: boolean;
  trackerName?: string;
}
export interface Styling extends Fields {
  globalBeaconColor?: string;
  globalBeaconStyle?: string;
  globalHotspotStyling?: string;
  globalStyling?: string;
}
export interface AccountFlags extends Fields {
  clickstreamEnabled?: boolean;
  gates?: {
    enableCTTEventIntegrations?: boolean;
    enableCTTTargetHealthCheck?: boolean;
    responseFormatV2Enabled?: boolean;
  };
  skipAutoProperties?: boolean;
  stripQueryParams?: boolean | null;
}
/** The account data that Appcues puts in `window.AppcuesBundleSettings`. */
export interface BundleSettings extends Fields {
  account?: AccountFlags;
  accountId?: string;
  API_HOSTNAME?: string;
  defaultAppId?: string | null;
  events?: CustomEvent[];
  GENERIC_BUNDLE_DOMAIN?: string;
  integrations?: Record<string, Integration>;
  snippets?: Fields | null;
  styling?: Styling;
  VERSION?: string;
}
/** The page options in `window.AppcuesSettings`. */
export interface PageSettings extends Fields {
  /** A selector for the element that content is added to. */
  customContainer?: string;
  enableURLDetection?: boolean;
  gaTracker?: string;
  /** Minutes without activity after which a session ends. */
  sessionDuration?: number;
  userIdSignature?: string;
}

export interface Site {
  accountId: string;
  apiHost: string;
  bundle: BundleSettings;
  fastBase: string;
  flags: AccountFlags;
  /** Read each time, because pages change these options after loading. */
  page: () => PageSettings;
  styling: Styling;
}

export const createSite = (
  accountId: string,
  region: "eu" | "us",
  bundle: BundleSettings,
  page: () => PageSettings
): Site => {
  const european = region === "eu";
  return {
    accountId,
    apiHost:
      textOf(bundle.API_HOSTNAME) ??
      (european ? "api.eu.appcues.net" : "api.appcues.net"),
    bundle: { ...bundle, accountId },
    fastBase:
      textOf(bundle.GENERIC_BUNDLE_DOMAIN) ??
      (european ? "https://fast.eu.appcues.com" : "https://fast.appcues.com"),
    // SAFETY: Every member of the flags is optional and compared with `true`.
    flags: fieldsOf(bundle.account) as AccountFlags,
    page,
    // SAFETY: Every member of the styling is optional text.
    styling: fieldsOf(bundle.styling) as Styling,
  };
};
