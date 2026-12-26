import { isFields, isPresent, listOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { asText, elementText, layerEntry, lookup } from "./page-values.js";

export type FieldName =
  | "cartCoupon"
  | "cartTotal"
  | "currency"
  | "email"
  | "image"
  | "name"
  | "orderId"
  | "phone"
  | "price"
  | "products"
  | "sku"
  | "subProductId";

/** One place to look for a field. The first place with a value wins. */
export type FieldReader =
  /** A path in the page's globals, such as `order.items[0].id`. */
  | { path: string }
  | { read: () => Value }
  /** An element. Its content, value, address or text is used. */
  | { selector: string }
  /** An element inside the schema.org product of the page. */
  | { productSelector: string };
export type FieldReaders = Partial<Record<FieldName, readonly FieldReader[]>>;

type Known = [id: number, reader: FieldReader];

const path = (value: string) => ({ path: value });
const selector = (value: string) => ({ selector: value });
const product = (value: string) => ({
  productSelector: `[itemprop="${value}"]`,
});
const read = (reader: () => Value) => ({ read: reader });

const inOrder = (field: string) => () => {
  const entry = layerEntry("ecommerce");
  const value = lookup(`ecommerce.purchase.actionField.${field}`, entry);
  return asText(value);
};
const linkedOrder = () => {
  const query = new URLSearchParams(location.search);
  return ["orderId", "order_id", "orderid"]
    .map((name) => query.get(name))
    .find(Boolean);
};
const statedOrder = () =>
  /Your order # is: (?<id>\d{4,20})\./u.exec(document.body?.textContent ?? "")
    ?.groups?.id;

const inner = (row: HTMLElement, query: string) =>
  row.querySelector<HTMLElement>(query)?.textContent ?? null;
const checkoutRows = () => {
  const step = lookup("Shopify.Checkout.step");
  if (step !== "contact_information" && step !== "thank_you") {
    return;
  }
  const rows = [...document.querySelectorAll<HTMLElement>(".product")];
  // Attentive stores the members in this order.
  const items = rows.map((row) => ({
    category: row.dataset.productType ?? null,
    name: inner(row, "tr > th.product__description"),
    price:
      inner(row, "tr > td.product__price")?.replaceAll(/[^\d.-]+/gu, "") ??
      null,
    quantity: inner(row, "tr > td.product__quantity"),
    sku: row.dataset.productId ?? null,
  }));
  return items.length > 0 ? items : undefined;
};
const checkoutLines = () => {
  const lines = listOf(lookup("Shopify.checkout.line_items")).filter(isFields);
  return lines.length > 0
    ? lines.map((line) => ({
        image: line.image_url,
        name: line.title,
        price: line.price,
        quantity: line.quantity,
        sku: line.sku,
      }))
    : undefined;
};

// Attentive reports the number of the place that answered, so the numbers are fixed.
const known: Record<FieldName, Known[]> = {
  cartCoupon: [
    [1, path("Shopify.checkout.discount.code")],
    [3, selector("#coupon_code")],
    [4, selector("coupon-code")],
    [5, selector("#promoCode")],
    [6, selector('[name="coupon"]')],
    [7, selector("#voucherCode")],
    [8, selector("#cartCoupon")],
    [9, selector(".cart-priceItem-postFix")],
    [10, selector("#promo-code")],
    [11, path("cart_json.discount_code")],
  ],
  cartTotal: [
    [1, selector("#cart_total")],
    [2, path("cart_json.subtotal_price")],
  ],
  currency: [
    [1, selector('[property="og:price:currency"]')],
    [2, product("priceCurrency")],
    [3, selector('[property="product:price:currency"]')],
  ],
  email: [
    [1, read(inOrder("email"))],
    [2, path("Shopify.checkout.email")],
    [4, selector('[name="billing[email]"]')],
    [5, path("conduit.cart.customer.email")],
    [6, path("order.email")],
    [7, path("transactionData.email")],
    [8, path("cart_json.email")],
    [9, selector(".thank-you__customer__email")],
    [10, selector("#gts-o-email")],
  ],
  image: [
    [1, selector('[property="og:image"]')],
    [2, product("image")],
    [3, path("_klaviyoItem.ImageURL")],
  ],
  name: [
    [1, selector('[property="og:title"]')],
    [2, product("name")],
    [3, path("_klaviyoItem.ProductName")],
    [4, path("yotpo.productName")],
  ],
  orderId: [
    [1, path("Shopify.checkout.order_id")],
    [2, read(inOrder("id"))],
    [3, read(() => layerEntry("transactionId")?.transactionId)],
    [4, read(() => layerEntry("transactionID")?.transactionID)],
    [5, path("order_data.merchant_order_id")],
    [6, path("DataLayer.Sale.Basket.orderid")],
    [7, path("sidecar.transactions.data.order_id")],
    [8, path("_ltk.Order.OrderNumber")],
    [9, path("__data.routing.locationBeforeTransitions.query.order_id")],
    [10, path("orderData.transactionId")],
    [11, path("pageTracker._intellisuggestOrderData.orderId")],
    [12, read(statedOrder)],
    [13, read(linkedOrder)],
    [14, path("USI_orderID")],
    [15, path("yotpoTrackConversionData.orderId")],
    [16, path("orderId")],
    [17, path("transactionData.orderId")],
    [18, path("orderID")],
    [19, path("cart_json.charge_id")],
  ],
  phone: [
    [1, path("Shopify.checkout.billing_address.phone")],
    [2, path("Shopify.checkout.shipping_address.phone")],
    [3, selector(".phone")],
    [4, selector("#billingAddress_phone")],
    [5, selector('[name="billing[telephone]"]')],
    [6, selector('[name="telephone"]')],
    [7, selector('[ng-bind="address.phoneNumber"]')],
    [8, selector("#phone")],
    [9, selector("#form_input_shipping_phone_whole")],
    [10, path("cart_json.phone")],
    [11, path("cart_json.shipping_address.phone")],
  ],
  price: [
    [1, selector('[property="og:price:amount"]')],
    [2, product("price")],
    [3, selector('[property="product:price:amount"]')],
  ],
  products: [
    [1, read(checkoutRows)],
    [2, read(checkoutLines)],
  ],
  sku: [
    [1, path("ShopifyAnalytics.meta.product.id")],
    [2, product("sku")],
    [3, product("id")],
    [4, path("item.SKU")],
  ],
  subProductId: [[1, path("ShopifyAnalytics.meta.selectedVariantId")]],
};

const readField = (reader: FieldReader, scope: ParentNode): Value => {
  if ("path" in reader) {
    return asText(lookup(reader.path));
  }
  if ("read" in reader) {
    return reader.read();
  }
  if ("selector" in reader) {
    return elementText(scope.querySelector(reader.selector));
  }
  const item = ["https:", "http:", ""]
    .map((scheme) =>
      scope.querySelector(`[itemtype="${scheme}//schema.org/Product"]`)
    )
    .find(isPresent);
  return elementText(item?.querySelector(reader.productSelector));
};

const isPicture = (value: Value) =>
  /^(?:https?|ftp):\/\/[^\s/.]+(?:\.[^\s/.]+)+/iu.test(asText(value) ?? "");

/** Look for a field. The source is the number of the place, or `c` for a custom one. */
export const findField = (
  name: FieldName,
  custom: FieldReaders = {},
  scope: ParentNode = document
) => {
  const readers: [number | "c", FieldReader][] = [
    ...(custom[name] ?? []).map((item): ["c", FieldReader] => ["c", item]),
    ...known[name],
  ];
  for (const [source, reader] of readers) {
    try {
      const value = readField(reader, scope);
      if (value && (name !== "image" || isPicture(value))) {
        return { source, value };
      }
    } catch {
      // Page data can have any shape, so try the next place.
    }
  }
};
