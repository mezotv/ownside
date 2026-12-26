import { fieldsOf, isFields, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { amount, count, lookup, shopVariant } from "./page-values.js";
import { codes } from "./sender.js";
import type { Sender } from "./sender.js";

export interface AttentiveProduct extends Fields {
  category?: string;
  image?: string;
  name?: string;
  price?: number | string;
  quantity?: number | string;
  sku?: string;
  subProductId?: string;
}
/** The members that Attentive documents for `__attentive.fireEvent()`. */
export interface AttentiveEventData extends AttentiveProduct {
  cart_coupon?: string;
  cart_discount?: string;
  cart_total?: number | string;
  currency?: string;
  email?: string;
  orderId?: string;
  phone?: string;
  products?: AttentiveProduct[];
}
export type AttentiveEventName =
  | "addtocart"
  | "checkout"
  | "pageview"
  | "productview"
  | "purchase";

const types = new Map<string, string>([
  ["addtocart", codes.cart],
  ["checkout", codes.checkout],
  ["pageview", codes.pageView],
  ["productview", codes.productView],
  ["purchase", codes.purchase],
]);

const describe = (type: string, data: Fields): Fields => ({
  cartCoupon: data.cart_coupon || "",
  cartDiscount: data.cart_discount || "",
  cartTotal: amount(data.cart_total) ?? "",
  category: data.category || "",
  currency: data.currency || "",
  email: data.email || "",
  image: data.image || "",
  isMEF: "true",
  name: data.name || "",
  orderId: data.orderId || "",
  phone: data.phone || "",
  price: amount(data.price) ?? "",
  quantity: count(data.quantity),
  sku: data.sku || "",
  subProductId:
    data.subProductId ||
    (type === codes.purchase
      ? shopVariant(true, data.sku)
      : String(lookup("ShopifyAnalytics.meta.selectedVariantId") ?? "")) ||
    "",
  type,
});

/** Report an event that the page describes itself, once per product. */
export const sendManualEvent = (sender: Sender, name: string, input: Value) => {
  const type = types.get(name.toLowerCase());
  if (!type) {
    sender.fail("invalid event type", name);
    return;
  }
  const data = fieldsOf(input);
  const products = listOf(data.products).filter(isFields);
  const listed = type === codes.purchase || type === codes.cart;
  if (listed && products.length === 0 && !data.name) {
    sender.fail("invalid products data", input);
    return;
  }
  const items =
    listed && products.length > 0
      ? products.map((product) => ({ ...data, ...product }))
      : [data];
  for (const item of items) {
    sender.send(type, describe(type, item));
  }
};
