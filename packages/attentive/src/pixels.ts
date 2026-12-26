import { isFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  amount,
  asText,
  count,
  lookup,
  shopProduct,
  shopVariant,
} from "./page-values.js";
import { sourceOrder, sources } from "./product-events.js";
import type { ProductEvent, SourceOrder } from "./product-events.js";
import { codes } from "./sender.js";

/** What the page tells about itself while a pixel is read. */
export interface PixelContext {
  /** The page's own cart buttons already report additions. */
  buttons: boolean;
  /** Products of the current order, if the page named them. */
  ordered: () => Value;
  preferSku: boolean;
  /** Turn a pixel event that Attentive does not know into a product event type. */
  rename: ((event: string, pixel: Fields) => string | undefined) | undefined;
  sources: SourceOrder | undefined;
}

const parse = (query: string) => {
  const pairs: Fields = {};
  for (const pair of query.replace(/^\?/u, "").split("&")) {
    const [name = "", value = "undefined"] = pair.split("=");
    pairs[name] = decodeURIComponent(value);
  }
  return pairs;
};
const idList = (value: Value) =>
  (asText(value) ?? "").replaceAll(/[[\]"']/gu, "").split(/[,|]/u);

const facebookTypes = new Map<string, string>([
  ["addtocart", codes.cart],
  ["purchase", codes.purchase],
  ["purchaseecommerce", codes.purchase],
  ["vantagepurchase", codes.purchase],
  ["viewcontent", codes.productView],
]);

const readFacebook = (pixel: Fields, context: PixelContext) => {
  const name = asText(pixel.ev) ?? "";
  const type =
    facebookTypes.get(name.toLowerCase()) ??
    context.rename?.(name.toLowerCase(), pixel);
  if (
    !type ||
    (name === "AddToCart" && context.buttons) ||
    pixel.criteo_audience_3_0
  ) {
    return [];
  }
  const purchase = type === codes.purchase;
  const total = pixel["cd[value]"] || null;
  const source = sources.facebook;
  const shared = {
    category: pixel["cd[content_category]"] || null,
    currency: pixel["cd[currency]"] || null,
    name: pixel["cd[content_name]"] || null,
    source,
    type,
  };
  const ordered = context.ordered();
  if (Array.isArray(ordered)) {
    return ordered.filter(isFields).map((item): ProductEvent => ({
      cartTotal: amount(total),
      category: item.category || null,
      image: item.image || null,
      name: item.name || null,
      price: amount(item.price),
      quantity: count(item.quantity),
      sku: shopProduct(purchase, item.sku) || item.sku,
      source,
      type,
    }));
  }
  if (pixel["cd[contents]"]) {
    const contents = parseValue(asText(pixel["cd[contents]"]));
    const items = Array.isArray(contents) ? contents : [contents];
    return items.filter(isFields).map((item): ProductEvent => {
      const sku = shopProduct(purchase, item.id) || item.id || null;
      return {
        ...shared,
        cartTotal: total,
        price: amount(item.item_price),
        quantity: count(item.quantity),
        sku,
        subProductId: shopVariant(purchase, sku) || null,
      };
    });
  }
  const ids = idList(pixel["cd[content_ids]"]);
  return (type === codes.productView ? ids.slice(0, 1) : ids).map(
    (id): ProductEvent => ({
      ...shared,
      cartTotal: purchase ? total : null,
      orderId: pixel["cd[ar_order_id]"] || null,
      price: purchase ? null : amount(total),
      quantity: pixel["cd[num_items]"] || "1",
      sku: shopProduct(purchase, id) || id,
      subProductId: shopVariant(purchase, id) || null,
    })
  );
};

const shopifyTypes = new Map<string, string>([
  ["Added Product", codes.cart],
  ["Completed Order", codes.purchase],
  ["Viewed Product", codes.productView],
]);
const readShopify = (pixel: Fields, { preferSku }: PixelContext) => {
  const type = shopifyTypes.get(asText(pixel.event) ?? "");
  const id = preferSku
    ? pixel.sku || pixel.productId || pixel.id
    : pixel.productId || pixel.sku || pixel.id;
  if (!type || !id) {
    return [];
  }
  return idList(id).map((sku): ProductEvent => ({
    cartTotal: pixel.revenue || null,
    category: pixel.category || null,
    coupon: pixel.coupon || null,
    currency: pixel.currency || null,
    name: pixel.name || null,
    orderId: pixel.orderId || null,
    price: amount(pixel.price),
    quantity: count(pixel.quantity),
    sku,
    source: sources.shopify,
    type,
  }));
};

const googleNames: [string, string[]][] = [
  [
    codes.productView,
    [
      "Product Details",
      "view_item",
      "Viewed Product",
      "Product Viewed",
      "product detail view",
      "Product Details Viewed",
      "Product Detail Views",
      "product detail",
    ],
  ],
  [
    codes.cart,
    [
      "Adding To A Shopping Cart",
      "Add To Bag",
      "Add to Bag",
      "add_to_cart",
      "add to wishlist",
      "add to cart quickview",
      "add to cart standard",
      "Add To Cart",
      "Add to Cart",
      "Added Product",
      "Cart Item Added",
      "addToCart",
      "Product Add To Cart",
      "Ecommerce:Items Added to Cart",
      "add to cart",
      "AddToCart",
    ],
  ],
  [
    codes.purchase,
    [
      "Purchase",
      "Completed Order",
      "sale",
      "Transaction",
      "transaction",
      "Checkout Order Completed",
      "orderComplete",
      "OnePageCheckout",
      "Ecommerce:Purchase",
      "purchase",
    ],
  ],
];
const googleTypes = new Map(
  googleNames.flatMap(([type, names]) =>
    names.map((name): [string, string] => [name, type])
  )
);
const readGoogle = (pixel: Fields) => {
  const { t: hit, tr: total } = pixel;
  if (hit !== "event" && hit !== "transaction" && pixel.pa !== "purchase") {
    return [];
  }
  const type = [pixel.ec, pixel.ea, pixel.el, hit, pixel.pa]
    .map((name) => googleTypes.get(asText(name) ?? ""))
    .find(Boolean);
  if (!type) {
    return [];
  }
  const purchase = type === codes.purchase;
  const shared = {
    cartTotal: amount(total),
    source: sources.googleAnalytics,
    type,
  };
  const events: ProductEvent[] = hit === "transaction" ? [shared] : [];
  for (let index = 1; pixel[`pr${index}id`]; index += 1) {
    const id = pixel[`pr${index}id`];
    const sku = String(shopProduct(purchase, id) || id).replaceAll(
      /['"]/gu,
      ""
    );
    events.push({
      ...shared,
      category: pixel[`pr${index}ca`],
      name: pixel[`pr${index}nm`],
      price: amount(pixel[`pr${index}pr`]),
      quantity: count(pixel[`pr${index}qt`]),
      sku,
      subProductId: shopVariant(purchase, sku) || null,
    });
  }
  return events;
};

const readers = [
  { host: "https://www.facebook.com", read: readFacebook },
  { host: "v.shopify", read: readShopify },
  { host: "www.google-analytics.com", read: readGoogle },
];

/** Read product events from the requests that other tags on the page made. */
export const readPixels = (urls: string[], context: PixelContext) =>
  readers.flatMap(({ host, read }) =>
    urls
      .filter((url) => url.includes(host))
      .flatMap((url) => {
        try {
          return read(parse(url.slice(url.indexOf("?") + 1)), context);
        } catch {
          // Another tag sent an address that is not valid.
          return [];
        }
      })
      .filter(({ source = "", type }) =>
        sourceOrder(type, context.sources).includes(source)
      )
  );

/** Shopify themes name the template of the page. */
export const shopifyView = (): ProductEvent[] => {
  const template = lookup("theme.template");
  return lookup("Shopify") &&
    template &&
    template !== "404" &&
    location.href.includes("/products")
    ? [{ source: sources.shopify, type: codes.productView }]
    : [];
};
