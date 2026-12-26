import { memberOf } from "@ownside/core/forms";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";

import { bodyOf } from "./wire.js";

const quoted = (names: readonly string[]) =>
  names.map((name) => `[${name}]`).join(",");

/** Marks that shops put on buttons which add a product. */
const addMarks = [
  ...["cart", "bag", "basket"].map((name) => `aria-label*="add to ${name}" i`),
  'itemtype*="BuyAction"',
  'data-gtm-event="add_to_cart"',
  'data-ga4-event="add_to_cart"',
  'data-analytics-event="Product Added"',
  'data-track="add-to-cart"',
  'data-track*="add_to_cart"',
  'data-action="add-to-cart"',
  'data-action="addToCart"',
  'data-event="add-to-cart"',
  'data-type="add-to-cart"',
  'data-button-type="add-cart"',
  'data-element-type="add-to-cart-button"',
  'data-essential-upsell-element="add-to-cart-button"',
  "data-atc-button",
  'name="add-to-cart"',
  'data-testid*="add-to-cart"',
];
const plus = ':is([name*="add"],[class*="add"],[name*="plus"],[class*="plus"])';
const addButtons = [
  quoted(addMarks),
  'form:is([action*="cart"],[action*="add"]) button[type="submit"]',
  `form:is([action*="cart"],[action*="add"]) button${plus}`,
  "#AddToCart,#product-addtocart-button",
  ":is(button,a,input).product-form__submit",
  ".add_to_cart_button,.single_add_to_cart_button,.action.tocart",
  ':is(button,a,input,[role="button"]):is(.add-to-cart,.btn-addtocart,.addtocart,[class*="AddToCart"],[class*="add-to-cart"],[class*="addToCart"])',
].join(",");

const removes = (attribute: string, verb: string, thing: string) =>
  `[${attribute}*="${verb}" i][${attribute}*="${thing}" i]`;
const removeButtons = [
  ...["cart", "bag", "basket", "item", "product"].map((thing) =>
    removes("aria-label", "remove", thing)
  ),
  removes("aria-label", "delete", "item"),
  ...[
    "data-gtm-event",
    "data-ga4-event",
    "data-action",
    "data-event",
    "data-type",
    "data-track",
    "data-testid",
    "class",
  ].map((attribute) => removes(attribute, "remove", "cart")),
  removes("data-analytics-event", "remove", "product"),
  removes("class", "delete", "cart"),
  "cart-remove-button",
  'a[href*="/cart/change"][href*="quantity=0"]',
].join(",");

const variantOf = (text: string | null | undefined) => {
  const id = text?.split(":")[0];
  return id && /^\d+$/u.test(id) ? id : undefined;
};
/** Shop forms often have a field with the name "id", which hides the form's own. */
const productInForm = (form: HTMLFormElement) => {
  const field = memberOf(form, "querySelector").call(
    form,
    'input[name*="product-id"]'
  );
  if (field instanceof HTMLInputElement) {
    return field.value;
  }
  const inId = /\d{13,14}/u.exec(memberOf(form, "id"))?.[0];
  const { product, productId } = memberOf(form, "dataset");
  if (inId || productId) {
    return inId ?? productId?.trim();
  }
  if (!product?.startsWith("{")) {
    return product;
  }
  const { id } = parseFields(product) ?? {};
  return id === undefined || id === null ? undefined : String(id);
};

/** Tell whether a click adds a product, and which one. */
const formOf = (target: Element) => {
  if (target instanceof HTMLFormElement) {
    return target;
  }
  return target instanceof HTMLButtonElement ? target.form : null;
};
export const addedProduct = (target: Element) => {
  const closest = memberOf(target, "closest").bind(target);
  if (!closest(addButtons)) {
    return;
  }
  const upsell = closest('[data-essential-upsell-element="product"]')
    ?.querySelector<HTMLElement>("[data-product-id]")
    ?.dataset.productId?.trim();
  const form = formOf(target);
  return { id: upsell || (form ? productInForm(form) : undefined) };
};

/** Tell whether a click removes a product, and which one. */
export const removedProduct = (target: Element) => {
  const closest = memberOf(target, "closest").bind(target);
  if (!closest(removeButtons)) {
    return;
  }
  for (const name of [
    "data-product-id",
    "data-product_id",
    "data-variant-id",
    "data-line-item-id",
  ]) {
    const id = closest(`[${name}]`)?.getAttribute(name)?.trim();
    if (id) {
      return { id };
    }
  }
  const item = closest("[data-item-key]");
  const key = item instanceof HTMLElement ? item.dataset.itemKey : undefined;
  const link = closest('a[href*="/cart/change"]')?.getAttribute("href") ?? "";
  const inLink = URL.canParse(link, location.origin)
    ? new URL(link, location.origin).searchParams.get("id")
    : undefined;
  return { id: variantOf(key) ?? variantOf(inLink) };
};

type ShopWindow = Window & { Shopify?: { routes?: { root?: string } } };
/** Ask a Shopify page for its cart. Other shops have none. */
export const readCartId = async (signal: AbortSignal) => {
  const page: ShopWindow = window;
  if (!page.Shopify) {
    return;
  }
  const root = page.Shopify.routes?.root ?? "/";
  const current = await fetch(`${root}cart.js`, { signal });
  const token = textOf(
    fieldsOf(parseFields(await bodyOf(current, signal))).token
  );
  if (!current.ok || token?.includes("?key=")) {
    return token;
  }
  const next = await fetch(`${root}cart/update.js`, {
    body: JSON.stringify({ lines: [], note: "" }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  });
  return textOf(parseFields(await bodyOf(next, signal))?.token);
};
