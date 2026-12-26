import { isNumber } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageLocation } from "./addresses.js";
import { productOf, recordsOf, textsOf } from "./insider-object.js";
import type { ObjectReader } from "./insider-object.js";
import type { Reporter } from "./reporter.js";
import { leadingNumber } from "./text.js";

/** A product as Insider's rules describe it. More fields are passed on. */
export interface InsiderProduct extends Fields {
  /** The category path, from general to specific. */
  cats?: string[];
  id?: string;
  img?: string;
  name?: string;
  /** The price in the currency of the page. */
  notConvertedPrice?: number;
  originalPrice?: number;
  /** The price in the preferred currency of the account. */
  price?: number;
  quantity?: number;
  url?: string;
}

/**
 * How Insider reads a shop. An account stores these rules as code. Here they are
 * functions. Rules that are left out read the data from `window.InsiderQueue`.
 */
export interface SystemRules {
  getCartCount: () => number;
  getCategories: () => string[];
  getCurrency: () => string;
  getCurrentProduct: () => InsiderProduct;
  getLang: () => string;
  getLocale: () => string;
  getOrderId: () => string;
  getPaidProducts: () => InsiderProduct[];
  getProductCategories: () => string[];
  getSearchKeyWords: () => string | false;
  getTotalCartAmount: () => number;
  getTotalWishlistAmount: () => number;
  getWishlistCount: () => number;
  getWishlistProducts: () => InsiderProduct[];
  isCouponCodeApplied: () => boolean;
  isOnAfterPaymentPage: () => boolean;
  isOnCartPage: () => boolean;
  isOnCategoryPage: () => boolean;
  isOnCouponPage: () => boolean;
  isOnMainPage: () => boolean;
  isOnProductPage: () => boolean;
  isOnRegSuccessPage: () => boolean;
  isOnWishlistPage: () => boolean;
  isUserLoggedIn: () => boolean;
  /** Watch for products that the visitor adds to the cart. */
  spAddToCart: () => void;
  triggerCartButton: () => void;
  triggerWishlistButton: () => void;
}
export type RuleName = keyof SystemRules;

const amount = (value: Fields[string]) => leadingNumber(value ?? 0) || 0;

// Without rules from the account there is nothing to watch.
const nothing = () => null;

/** Read the rules from the data that the queue collected. */
const objectRules = (
  data: ObjectReader,
  convert: (price: number, currency: string) => number,
  preferredCurrency: string
) => {
  const pageType = () => data.raw("page", "type");
  const isOn = (type: string) => () => pageType() === type;
  const onPurchase = () =>
    ["Confirmation", "purchase"].includes(String(pageType()));
  const cart = () => (onPurchase() ? "transaction" : "basket");
  const lines = () => {
    const found = recordsOf(data.raw(cart(), "line_items"));
    return found.length > 0 ? found : recordsOf(data.raw(cart(), "items"));
  };
  const currency = () =>
    String(
      data.raw("product", "currency") ||
        data.raw(cart(), "currency") ||
        data.raw("page", "currency") ||
        preferredCurrency
    );
  const describe = (item: Fields): InsiderProduct => {
    const product = productOf(item);
    const own = String(product.currency || currency());
    const sale = amount(product.unit_sale_price ?? product.unit_price);
    return {
      ...product,
      cats: textsOf(product.taxonomy),
      id: String(product.id ?? ""),
      img: String(product.product_image_url ?? ""),
      name: encodeURIComponent(String(product.name ?? "")),
      notConvertedPrice: sale,
      originalPrice: amount(product.unit_price ?? sale),
      price: convert(sale, own),
      quantity: amount(item.quantity ?? 1),
      url: String(product.url ?? pageLocation()),
    };
  };
  const language = () => String(data.raw("user", "language") || "en_US");
  const rules: SystemRules = {
    getCartCount: () =>
      lines().reduce((total, item) => total + amount(item.quantity ?? 1), 0),
    getCategories: () => textsOf(data.raw("page", "breadcrumb")),
    getCurrency: currency,
    getCurrentProduct: () => describe(data.part("product")),
    getLang: language,
    getLocale: language,
    getOrderId: () => String(data.raw("transaction", "order_id") ?? ""),
    getPaidProducts: () => lines().map((item) => describe(item)),
    getProductCategories: () => textsOf(data.raw("product", "taxonomy")),
    getSearchKeyWords: () => false,
    getTotalCartAmount: () =>
      convert(
        amount(data.raw(cart(), "total")) -
          amount(data.raw(cart(), "shipping_cost")),
        currency()
      ),
    getTotalWishlistAmount: () => 0,
    getWishlistCount: () => 0,
    getWishlistProducts: () => [],
    isCouponCodeApplied: () => false,
    isOnAfterPaymentPage: onPurchase,
    isOnCartPage: isOn("Basket"),
    isOnCategoryPage: isOn("Category"),
    isOnCouponPage: () => false,
    isOnMainPage: isOn("Home"),
    isOnProductPage: isOn("Product"),
    isOnRegSuccessPage: () => false,
    isOnWishlistPage: () => false,
    isUserLoggedIn: () => Boolean(data.raw("user", "uuid")),
    spAddToCart: nothing,
    triggerCartButton: nothing,
    triggerWishlistButton: nothing,
  };
  return { describe, rules };
};

/** Call the account's rules. A rule that throws is reported and has no answer. */
export const createRules = (options: {
  convert: (price: number, currency: string) => number;
  data: ObjectReader;
  preferredCurrency: string;
  report: Reporter["report"];
  rules: Partial<SystemRules>;
}) => {
  const { describe, rules: defaults } = objectRules(
    options.data,
    options.convert,
    options.preferredCurrency
  );
  const ask = <Name extends RuleName>(name: Name) => {
    // SAFETY: Both records hold the rule with this name under this name.
    const rule = (options.rules[name] ?? defaults[name]) as () => ReturnType<
      SystemRules[Name]
    >;
    try {
      return rule();
    } catch (error) {
      options.report(error instanceof Error ? error : new Error(String(error)));
    }
  };
  return Object.assign(ask, {
    /** Read a number. Rules that fail count as zero. */
    amount: (name: "getCartCount" | "getTotalCartAmount") => {
      const value = ask(name);
      return isNumber(value) ? value : amount(value);
    },
    /** Read a product that the page describes in the Insider object's format. */
    product: describe,
  });
};
export type Rules = ReturnType<typeof createRules>;
