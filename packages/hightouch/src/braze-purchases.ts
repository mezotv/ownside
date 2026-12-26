import type { AnalyticsEvent } from "@ownside/analytics-js/context";
import {
  isCallable,
  isFields,
  isNumber,
  isPresent,
  isText,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import { warnBraze } from "./braze-attributes.js";
import type { BrazeSdk } from "./braze-sdk.js";

export interface BrazePurchase {
  currency: string;
  price: number;
  productId: string;
  properties: Fields;
  quantity: number;
}
type Detect = (event: AnalyticsEvent) => boolean;
export interface PurchaseOptions {
  /** Used when an event names no valid currency. */
  defaultCurrency?: string;
  /** Names of the events that are purchases, or a function that decides. */
  purchaseDetection?: string[] | Detect;
  /** One purchase for each product or for the whole order. */
  purchaseGrouping?:
    | { mode: "perOrder" }
    | { identifier?: "name" | "sku"; mode: "perProduct" };
  /** Change a purchase, or return nothing to skip it. */
  transformPurchase?: (
    purchase: BrazePurchase,
    source: { event: AnalyticsEvent; order: Fields; product?: Fields }
  ) => BrazePurchase | null | undefined;
}

const currencyOf = (value: Value) => {
  const code = isText(value) ? value.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/u.test(code) ? code : undefined;
};
const parseCurrency = (value: Value, standard: string | undefined) => {
  const code = currencyOf(value) ?? currencyOf(standard);
  if (code) {
    return code;
  }
  throw new RangeError(
    standard === undefined
      ? "Braze purchase rejected: the event has no valid currency and defaultCurrency is not set"
      : "Braze purchase rejected: defaultCurrency must be a three-letter code"
  );
};

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const parseNumber = (value: Value) => {
  if (isNumber(value)) {
    return value;
  }
  const text = isText(value) ? value.trim() : "";
  return decimal.test(text) ? Number(text) : Number.NaN;
};
const parsePrice = (value: Value) => {
  const price = parseNumber(value);
  if (!Number.isFinite(price)) {
    throw new RangeError(
      "Braze purchase rejected: the price is not a finite number"
    );
  }
  return price;
};
const parseQuantity = (value: Value = 1) => {
  const quantity = parseNumber(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new RangeError(
      "Braze purchase rejected: the quantity is not a whole number from 1 to 100"
    );
  }
  return quantity;
};

/** Leave out properties without a value. */
export const defined = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  );

/** Turns events about orders into Braze purchases and others into custom events. */
export class BrazeOrders {
  readonly #options: PurchaseOptions;

  constructor(options: PurchaseOptions) {
    this.#options = options;
  }

  track(sdk: BrazeSdk, event: AnalyticsEvent) {
    const { event: name = "", properties = {} } = event;
    if (!this.#isPurchase(event)) {
      sdk.logCustomEvent(name, defined(properties));
      return;
    }
    const { defaultCurrency, purchaseGrouping } = this.#options;
    const currency = parseCurrency(properties.currency, defaultCurrency);
    const products = Array.isArray(properties.products)
      ? properties.products.filter(isFields)
      : [];
    if (purchaseGrouping?.mode === "perOrder" || !products.length) {
      const { quantity, revenue, total } = properties;
      this.#log(
        sdk,
        {
          currency,
          price: parsePrice(revenue === undefined ? total : revenue),
          productId: name,
          properties: { ...properties },
          quantity: parseQuantity(quantity),
        },
        { event, order: properties }
      );
      return;
    }
    const { products: _products, ...shared } = properties;
    const byName = purchaseGrouping?.identifier === "name";
    for (const [index, product] of products.entries()) {
      const { price, quantity, ...details } = product;
      const id = byName
        ? product.name
        : (product.sku ?? product.product_id ?? product.name);
      try {
        this.#log(
          sdk,
          {
            currency,
            price: parsePrice(price),
            productId: isPresent(id) ? String(id) : "",
            properties: { ...shared, ...details },
            quantity: parseQuantity(quantity),
          },
          { event, order: properties, product }
        );
      } catch (error) {
        warnBraze(
          `skipped purchase for product at index ${index}`,
          error instanceof Error ? error : String(error)
        );
      }
    }
  }

  #isPurchase(event: AnalyticsEvent) {
    const { purchaseDetection = ["Order Completed", "Completed Order"] } =
      this.#options;
    if (!isCallable<Detect>(purchaseDetection)) {
      return purchaseDetection.includes(event.event ?? "");
    }
    try {
      return purchaseDetection(event);
    } catch (error) {
      warnBraze(
        "purchaseDetection threw",
        error instanceof Error ? error : String(error)
      );
      return false;
    }
  }

  #log(
    sdk: BrazeSdk,
    purchase: BrazePurchase,
    source: { event: AnalyticsEvent; order: Fields; product?: Fields }
  ) {
    const { defaultCurrency, transformPurchase } = this.#options;
    let result: BrazePurchase | null | undefined = purchase;
    try {
      if (transformPurchase) {
        const own = { ...purchase, properties: { ...purchase.properties } };
        result = transformPurchase(own, source);
      }
    } catch (error) {
      warnBraze(
        "transformPurchase threw",
        error instanceof Error ? error : String(error)
      );
    }
    if (!result) {
      return;
    }
    const { currency, price, productId, properties, quantity } = result;
    if (!isText(productId) || !productId) {
      warnBraze("skipped purchase: missing productId");
      return;
    }
    sdk.logPurchase(
      productId,
      parsePrice(price),
      parseCurrency(currency, defaultCurrency),
      parseQuantity(quantity),
      defined(properties)
    );
  }
}
