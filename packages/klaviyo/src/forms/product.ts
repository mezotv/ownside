import { readCookie } from "@ownside/core/cookies";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";

import { readReply } from "../replies.js";

/** The version of a product that the page shows, such as one size. */
export interface Variant {
  id: string;
  isSoldOut: boolean;
  /** Missing when the shop did not say. */
  tags: readonly string[] | undefined;
}
export type Platform = "bigcommerce" | "custom" | "shopify";

const trigger = ".klaviyo-bis-trigger";
/** Every shop marks its button in another way, so the exact marks come first. */
const buttons = {
  bigcommerce: [
    trigger,
    "input#form-action-addToCart[type=submit]",
    "button[data-button-type=add-cart]",
    "button[data-action=add-to-cart]",
    "form[action*='/cart.php'] input[type=submit]",
    "form[action*='/cart.php'] button[type=submit]",
    "form[data-cart-item-add] input[type=submit]",
    "form[data-cart-item-add] button[type=submit]",
  ],
  shopify: [
    trigger,
    "button[name=add]:not([type=button])",
    "button.product-form__submit",
    "input[name=add][type=submit]",
    "button[type=submit][form*=product-form]",
    "button[data-testid=add-to-cart]",
    "button[type=submit][data-product-form]",
    "form[action*='/cart/add'] button[type=submit]",
    "form[action*='/cart/add'] input[type=submit]",
  ],
};
const guesses = [
  "button[type=submit][class*=add]",
  "button[type=submit][class*=cart]",
  "input[type=submit][class*=add]",
  "input[type=submit][class*=cart]",
  "button[id*=add]",
  "input[id*=add]",
];

const has = (selector: string) => document.querySelector(selector) !== null;
/** Which shop software made the page. */
export const detectPlatform = (): Platform => {
  if (
    "Shopify" in window ||
    has(
      "meta[name=shopify-digital-wallet],meta[name=shopify-checkout-api-token]"
    )
  ) {
    return "shopify";
  }
  if (
    has("meta[property='og:type'][content=product]") &&
    has("input[name=product_id]")
  ) {
    return "bigcommerce";
  }
  return has("script[src*='cdn.shopify.com'],link[href*='cdn.shopify.com']")
    ? "shopify"
    : "custom";
};

const isProductPage = (platform: Platform) =>
  document.querySelector(`a${trigger}`) !== null ||
  (platform === "shopify"
    ? location.pathname.includes("/products/")
    : document.querySelector("meta[property='og:type'][content=product]") !==
      null);

/** Find the button that a product page shows for its cart. */
export const findCartButton = () => {
  const platform = detectPlatform();
  if (platform === "custom") {
    return;
  }
  for (const selector of [...buttons[platform], ...guesses]) {
    const button = document.querySelector<HTMLElement>(selector);
    if (button) {
      return button;
    }
  }
};

const freshness = 5000;
const replies = new Map<string, { time: number; value: Fields }>();
/** Product pages change often, so an answer is good for a few seconds. */
const load = async (key: string, address: string, init: RequestInit) => {
  const known = replies.get(key);
  if (known && Date.now() - known.time < freshness) {
    return known.value;
  }
  const response = await fetch(address, init);
  const value = response.ok
    ? parseFields(await readReply(response))
    : undefined;
  if (value) {
    replies.set(key, { time: Date.now(), value });
  }
  return value;
};

const isShopifyVariant = (value: Value) => {
  const { available, id, price } = fieldsOf(value);
  return isNumber(id) && isFlag(available) && isNumber(price);
};
const chosenVariant = () => {
  const input = document.querySelector<HTMLInputElement | HTMLSelectElement>(
    "input[name=id],select[name=id]"
  );
  const id =
    new URLSearchParams(location.search).get("variant") || input?.value;
  return id ? Number(id) : Number.NaN;
};
const readShopify = async (
  signal: AbortSignal
): Promise<Variant | undefined> => {
  const handle = /\/products\/(?<handle>[^/?#]+)/u.exec(location.pathname)
    ?.groups?.handle;
  if (!handle) {
    return;
  }
  const locale = (location.pathname.split("/products/")[0] ?? "").replaceAll(
    "/",
    ""
  );
  const folder = /^[A-Za-z]{2}(?:-[A-Za-z]{2})?$/u.test(locale)
    ? `/${locale}`
    : "";
  const address = `//${location.hostname}${folder}/products/${handle}.js`;
  // Another attempt follows a failure, as in the original.
  const reply =
    (await load(address, address, { signal })) ??
    (await load(address, address, { signal }));
  const product = isFields(reply?.product) ? reply.product : fieldsOf(reply);
  const { tags, title } = product;
  const variants = listOf(product.variants);
  if (
    !isNumber(product.id) ||
    !isText(title) ||
    !Array.isArray(product.variants) ||
    !variants.every(isShopifyVariant) ||
    !Array.isArray(tags) ||
    !tags.every((tag) => isText(tag))
  ) {
    throw new Error("The shop gave no product");
  }
  const items = variants.map(fieldsOf);
  const chosen = chosenVariant();
  const variant =
    items.find(({ id }) => id === chosen) ??
    items.find(({ available }) => available === true) ??
    items[0];
  return (
    variant && {
      id: String(variant.id),
      isSoldOut: variant.available !== true,
      tags: tags.filter((tag) => isText(tag)),
    }
  );
};

const readBigCommerce = async (
  signal: AbortSignal
): Promise<Variant | undefined> => {
  const form = `form[action$="//${location.hostname}/cart.php"]`;
  const product = document.querySelector<HTMLInputElement>(
    `${form} input[name=product_id]`
  )?.value;
  if (!product) {
    return;
  }
  const chosen = [
    ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      `${form} input[name^=attribute]:checked,${form} select[name^=attribute]`
    ),
  ]
    .map(({ name, value }) => `${name}=${value}`)
    .toSorted();
  const body = [`action=add&qty[]=1&product_id=${product}`, ...chosen].join(
    "&"
  );
  const token = readCookie("SF-CSRF-TOKEN");
  const address = `//${location.hostname}/remote/v1/product-attributes/${product}`;
  const reply = await load(`${address}?${body}`, address, {
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(token && { "X-CSRF-Token": token }),
    },
    method: "POST",
    signal,
  });
  const { instock, v3_variant_id: id } = fieldsOf(reply?.data);
  return isNumber(id) && isFlag(instock)
    ? { id: String(id), isSoldOut: !instock, tags: undefined }
    : undefined;
};

/** Read the product of this page. Other pages and unknown shops have none. */
export const readVariant = async (
  signal: AbortSignal
): Promise<Variant | undefined> => {
  const platform = detectPlatform();
  if (platform === "custom" || !isProductPage(platform)) {
    return;
  }
  try {
    return await (platform === "shopify"
      ? readShopify(signal)
      : readBigCommerce(signal));
  } catch {
    // Without an answer the product counts as available.
  }
};
