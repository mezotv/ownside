import { pause } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";
import { fieldsOf, textOf } from "@ownside/core/values";

import type { Account } from "./config.js";

interface PrivacyApi {
  analyticsProcessingAllowed: () => boolean;
  currentVisitorConsent?: () => { preferences?: string };
  marketingAllowed: () => boolean;
  preferencesProcessingAllowed: () => boolean;
}
type StoreWindow = Window & {
  Shopify?: {
    customerPrivacy?: PrivacyApi;
    loadFeatures?: (
      features: { name: string; version: string }[],
      onLoaded: (error?: Error) => void
    ) => void;
  };
};
const patience = 500;
const changes = ["visitorConsentCollected", "shopifyCustomerPrivacyApiLoaded"];

/** Follow the cookie choices that a visitor made in the banner of a Shopify store. */
export const createPrivacy = (
  account: Account,
  onChange: () => void,
  signal: AbortSignal
) => {
  // SAFETY: Every member is optional, so a page without them has the same type.
  const page = window as StoreWindow;
  const applies =
    account.flag("chat-respect-shopify-customer-privacy") &&
    (page.Shopify !== undefined || account.shopType === "shopify");
  let allowed = {
    analytics: !applies,
    preferences: !applies,
    tracking: !applies,
  };
  let isStarted = false;
  let isWithdrawn = false;
  let answer: string | undefined;
  const read = () => {
    const api = page.Shopify?.customerPrivacy;
    const before = answer;
    let next = { analytics: false, preferences: false, tracking: false };
    try {
      if (api) {
        answer = textOf(fieldsOf(api.currentVisitorConsent?.()).preferences);
        next = {
          analytics: api.analyticsProcessingAllowed(),
          preferences: api.preferencesProcessingAllowed() && answer !== "no",
          tracking: api.analyticsProcessingAllowed() && api.marketingAllowed(),
        };
      }
    } catch {
      // A store without a working privacy API gave no permission.
    }
    const changed =
      answer !== before ||
      next.analytics !== allowed.analytics ||
      next.preferences !== allowed.preferences ||
      next.tracking !== allowed.tracking;
    isWithdrawn = !next.tracking && (isWithdrawn || allowed.tracking);
    allowed = next;
    if (changed && isStarted) {
      onChange();
    }
  };
  const loaded = Promise.withResolvers<null>();
  if (applies) {
    read();
    for (const name of changes) {
      document.addEventListener(name, read, { signal });
    }
    const { customerPrivacy, loadFeatures } = page.Shopify ?? {};
    if (!customerPrivacy && isCallable(loadFeatures)) {
      page.Shopify?.loadFeatures?.(
        [{ name: "consent-tracking-api", version: "1.0" }],
        (failure) => {
          loaded.resolve(null);
          if (!failure && !signal.aborted) {
            read();
          }
        }
      );
    } else {
      loaded.resolve(null);
    }
  } else {
    loaded.resolve(null);
  }
  isStarted = true;
  return {
    /** The chat may measure the visit. */
    get analytics() {
      return allowed.analytics;
    },
    applies,
    /** The store asked, and the visitor has yet to answer. */
    get isOpen() {
      return applies && !allowed.preferences && answer === "";
    },
    get isRefused() {
      return applies && !allowed.preferences && answer === "no";
    },
    get isWithdrawn() {
      return isWithdrawn;
    },
    /** The chat may keep its state between visits. */
    get preferences() {
      return allowed.preferences;
    },
    /** The chat may measure the visit and connect it to orders. */
    get tracking() {
      return allowed.tracking;
    },
    /** Wait a moment for the store's privacy API. */
    async whenChosen() {
      if (applies) {
        await Promise.race([loaded.promise, pause(signal, patience)]);
      }
    },
  };
};
export type Privacy = ReturnType<typeof createPrivacy>;
