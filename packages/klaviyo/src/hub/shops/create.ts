// oxlint-disable class-methods-use-this -- These answer for one kind of store.
import { fieldsOf } from "@ownside/core/values";

import type { HubSettings } from "../settings.js";
import { HeadlessShop } from "./headless.js";
import { RoutedShop } from "./routed-shop.js";
import { SalesforceShop } from "./salesforce.js";
import { Shop, readParameter } from "./shop.js";
import { ShopifyShop } from "./shopify.js";

/** WooCommerce has no cart that the hub can use. */
class WooShop extends RoutedShop {
  override get currency() {
    const { wcAnalytics }: { wcAnalytics?: { commonProps?: object } } =
      // SAFETY: WooCommerce defines this global on the pages of its stores.
      window as Window & { wcAnalytics?: { commonProps?: object } };
    const { store_currency: currency } = fieldsOf({
      ...wcAnalytics?.commonProps,
    });
    return currency ? String(currency) : "USD";
  }
  override get startLink() {
    return "/shop";
  }
  override get searchQuery() {
    return readParameter("s");
  }
}

/** What the platform of the store can do for the hub. */
export const createShop = (signal: AbortSignal, settings: HubSettings) => {
  switch (settings.store) {
    case "shopify": {
      return new ShopifyShop(
        signal,
        settings.text("authentication", "shopifyStorefrontPublicAccessToken")
      );
    }
    case "shopify_headless": {
      return new HeadlessShop(
        signal,
        settings.storeDomain ?? "",
        settings.text("headlessShopifySettings", "storefrontApiPublicKey") ?? ""
      );
    }
    case "sfcc": {
      return new SalesforceShop(signal);
    }
    case "woocommerce": {
      return new WooShop(signal);
    }
    default: {
      return new Shop(signal);
    }
  }
};
