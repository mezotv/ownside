import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { createDelay } from "./delay.js";
import type { Logger } from "./logger.js";
import type { Network } from "./network.js";
import { hostOf } from "./site.js";
import type { State } from "./state.js";

const hoverDelay = 500;
const consentTimeout = 5000;
const cents = 100;

/** Copy members of one type, under the names that the service expects. */
const pick = (
  source: Fields,
  names: Record<string, string>,
  check: (value: Value) => boolean
): Fields =>
  Object.fromEntries(
    Object.entries(names).flatMap(([from, to]) =>
      check(source[from]) ? [[to, source[from]]] : []
    )
  );
const membersOf = (value: Value): Value[] =>
  Array.isArray(value) ? value : Object.values(fieldsOf(value));

const customerIn = (value: Value): Fields => {
  const customer = fieldsOf(value);
  return {
    ...pick(customer, { accepts_marketing: "acceptEmailMarketing" }, isFlag),
    ...pick(
      fieldsOf(customer.last_order),
      { created_at: "lastOrderDate" },
      isText
    ),
    ...pick(customer, { is_logged_in: "isLoggedIn" }, isFlag),
    ...pick(customer, { orders_count: "orderCount" }, isNumber),
    ...pick(customer, { tags: "tags" }, isText),
  };
};
const itemIn = (value: Value): Fields => ({
  ...pick(
    fieldsOf(value),
    {
      price: "price",
      product_id: "productId",
      quantity: "quantity",
      totalPrice: "totalPrice",
      variant_id: "id",
    },
    isNumber
  ),
  ...pick(
    fieldsOf(value),
    { collections: "collections", sku: "sku", tags: "tags" },
    isText
  ),
});
const cartIn = (value: Value): Fields => {
  const cart = fieldsOf(value);
  const total = pick(cart, { total_price: "cartValue" }, isNumber);
  if (!isFields(cart.items) && !Array.isArray(cart.items)) {
    return total;
  }
  return {
    ...total,
    cart: {
      ...pick(
        cart,
        { item_count: "totalQuantity", total_price: "amount" },
        isNumber
      ),
      ...pick(cart, { currency: "currency" }, isText),
      items: membersOf(cart.items)
        .map(itemIn)
        .filter((item) => item.productId !== undefined),
    },
  };
};
const ordersIn = (value: Value): Fields =>
  isFields(value) || Array.isArray(value)
    ? {
        orders: membersOf(value).map((entry) => {
          const order = fieldsOf(entry);
          const { items } = order;
          return {
            ...pick(order, { date: "date" }, isText),
            ...((isFields(items) || Array.isArray(items)) && {
              items: membersOf(items).map((item) => ({
                ...pick(fieldsOf(item), { id: "id" }, isNumber),
                ...pick(fieldsOf(item), { sku: "sku" }, isText),
              })),
            }),
          };
        }),
      }
    : {};

export const isShopify = () => hostOf(window).Shopify !== undefined;
const productHandle = () => location.pathname.split("/").at(-1);
const variantOf = () => new URLSearchParams(location.search).get("variant");

/** What a Shopify page says about the product, the customer and the cart. */
export const shopifyContext = (properties: Fields): Fields => {
  const meta = hostOf(window).ShopifyAnalytics?.meta;
  return {
    productHandle: meta?.product ? productHandle() : undefined,
    productId: meta?.product?.id?.toString(),
    shopifyProperties: {
      ...customerIn(properties.customer),
      ...cartIn(properties.cart),
      ...ordersIn(properties.orders),
    },
    variantId: meta?.selectedVariantId,
  };
};

const plain = (html: string) =>
  new DOMParser().parseFromString(html, "text/html").body.textContent;
export interface CartItem {
  imageAlt: string;
  imageSrc: string;
  name: string;
  price: number;
  productId: number;
  quantity: number;
  variantId: number;
}
export interface Cart {
  currency: string;
  items: CartItem[];
  originalTotalPrice: number;
  totalPrice: number;
}
/** Read the current cart of the shop. */
export const fetchCart = async (network: Network): Promise<Cart> => {
  if (!isShopify()) {
    throw new Error("Not on Shopify");
  }
  const root = hostOf(window).Shopify?.routes?.root;
  if (!root) {
    throw new Error("Not on Shopify or missing route");
  }
  let response: Response;
  try {
    response = await network.fetch(`${root}cart.js`);
  } catch {
    throw new Error("Failed to fetch Shopify cart");
  }
  if (!response.ok) {
    throw new Error(`Shopify cart fetch failed: ${response.status}`);
  }
  const cart = parseFields(await response.text()) ?? {};
  return {
    currency: textOf(cart.currency) ?? "",
    items: listOf(cart.items).map((value) => {
      const item = fieldsOf(value);
      const image = fieldsOf(item.featured_image);
      return {
        imageAlt: plain(textOf(image.alt) ?? ""),
        imageSrc: textOf(image.url) ?? "",
        name: plain(textOf(item.title) ?? ""),
        price: (numberOf(item.price) ?? 0) / cents,
        productId: numberOf(item.product_id) ?? 0,
        quantity: numberOf(item.quantity) ?? 0,
        variantId: numberOf(item.variant_id) ?? 0,
      };
    }),
    originalTotalPrice: (numberOf(cart.original_total_price) ?? 0) / cents,
    totalPrice: (numberOf(cart.total_price) ?? 0) / cents,
  };
};

/** Report variant changes and interest in the cart button. */
export const watchShop = (scope: Scope, activity: ActivityLog) => {
  if (!isShopify()) {
    return;
  }
  const product = hostOf(window).ShopifyAnalytics?.meta?.product
    ? productHandle()
    : null;
  let variant = variantOf();
  const observer = new MutationObserver(() => {
    const next = variantOf();
    if (next !== variant) {
      variant = next;
      activity.track("INTERACTION", {
        payload: { productId: product, variantId: next },
        type: "VARIANT_CHANGE",
      });
    }
  });
  observer.observe(document, { childList: true, subtree: true });
  scope.add(() => observer.disconnect());
  const button = document.querySelector(
    'form[action="/cart/add"] button[type="submit"]'
  );
  if (!button) {
    return;
  }
  const delay = createDelay(scope);
  scope.listen(button, "mouseenter", () => {
    delay.set(
      () => activity.track("INTERACTION", { type: "HOVER_ADD_TO_CART" }),
      hoverDelay
    );
  });
  scope.listen(button, "mouseleave", delay.cancel);
  scope.listen(button, "mousedown", delay.cancel);
};

/** Follow the answer that a visitor gives to Shopify's own cookie banner. */
export const followShopConsent = (
  scope: Scope,
  { grant, setDefaultConsent }: State,
  { ignored, logger }: { ignored: boolean; logger: Logger }
) => {
  const view = hostOf(window);
  const shop = view.Shopify;
  if (ignored || view._wisepopsIgnoreConsentAPI === true || !shop) {
    return;
  }
  const allowed = () => shop.customerPrivacy?.marketingAllowed?.() === true;
  if (allowed()) {
    grant();
    return;
  }
  if (!shop.loadFeatures) {
    return;
  }
  setDefaultConsent(false);
  const remove = scope.listen(document, "visitorConsentCollected", (event) => {
    if (event.detail?.marketingAllowed) {
      grant();
      remove();
    }
  });
  shop.loadFeatures(
    [{ name: "consent-tracking-api", version: "0.1" }],
    (failure) => {
      if (failure) {
        logger.log("error", "Failed to load Shopify consent tracking api");
      }
      if (scope.active && allowed()) {
        grant();
      }
    }
  );
  scope.timeout(() => {
    if (!shop.customerPrivacy) {
      grant();
      logger.log("warn", "Timeout while loading Shopify consent tracking API");
    }
  }, consentTimeout);
};
