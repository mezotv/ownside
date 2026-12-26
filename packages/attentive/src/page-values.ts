import {
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Holder = Fields | Value[] | Window;
const own = (holder: Holder, name: string): Value => {
  // SAFETY: Page data is only read through the guards for JSON values.
  const members = holder as Fields;
  return name in holder ? members[name] : undefined;
};

/** Read page data by a path such as `Shopify.checkout.email` or `orders[0].id`. */
export const lookup = (path: string, root?: Value): Value => {
  const names = path.match(/[\w$-]+/gu) ?? [];
  let current: Value = root;
  for (const [index, name] of names.entries()) {
    if (index === 0 && root === undefined) {
      current = own(window, name);
    } else if (isFields(current) || Array.isArray(current)) {
      current = own(current, name);
    } else {
      return undefined;
    }
  }
  return current;
};

/** The first entry of the page's data layer that has the given member. */
export const layerEntry = (member: string): Fields | undefined =>
  listOf(lookup("dataLayer"))
    .filter((entry) => isFields(entry))
    .find((entry) => Boolean(entry[member]));

export const asText = (value: Value) =>
  isText(value) || isNumber(value) ? String(value) : undefined;

/** The number that a text such as `20px` starts with, or zero. */
export const leadingNumber = (text = "") =>
  Number(/^-?(?:\d+(?:\.\d*)?|\.\d+)/u.exec(text.trim())?.[0] ?? 0);

/** Format a price. Zero and text without digits give null. */
export const amount = (value: Value) => {
  const text = asText(value)?.replaceAll(/[^\d.]/gu, "");
  const parsed = leadingNumber(text);
  return parsed ? parsed.toFixed(2) : null;
};

export const count = (value: Value) => {
  const text = asText(value)?.replaceAll(/[^\d.]/gu, "");
  return String(Math.trunc(leadingNumber(text)) || 1);
};

/** What a person would read from an element. */
export const elementText = (element: Element | null | undefined) => {
  if (element instanceof HTMLMetaElement) {
    return element.content.trim();
  }
  if (element instanceof HTMLInputElement) {
    return (element.value || element.alt).trim();
  }
  if (element instanceof HTMLImageElement) {
    return (element.src || element.alt).trim();
  }
  return element?.textContent?.trim() ?? "";
};

export const phoneIn = (text: string) =>
  /^1?\d{10}$/u.exec(text.replaceAll(/[\s|()-]/gu, ""))?.[0];
export const emailIn = (text: string) => /\S+@\S+/u.exec(text)?.[0];

const shopLine = (sku: Value) =>
  listOf(lookup("Shopify.checkout.line_items"))
    .filter((line) => isFields(line))
    .find((line) => line.sku === sku || line.product_id === Number(sku));

const shopId = (purchase: boolean, sku: Value, line: string, path: string) => {
  const value = purchase ? shopLine(sku)?.[line] : lookup(path);
  return isPresent(value) ? asText(value) : undefined;
};
/** Shopify's product ID for a SKU, or for the product on this page. */
export const shopProduct = (purchase: boolean, sku: Value) =>
  shopId(purchase, sku, "product_id", "ShopifyAnalytics.meta.product.id");
export const shopVariant = (purchase: boolean, sku: Value) =>
  shopId(
    purchase,
    sku,
    "variant_id",
    "ShopifyAnalytics.meta.selectedVariantId"
  );
