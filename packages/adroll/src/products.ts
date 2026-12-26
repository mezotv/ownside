import { listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { without } from "./encode.js";
import type { ElementSource, ProductRules } from "./types.js";

type Source = ProductRules["regexp_group"];
const isElementSource = (source: Source): source is ElementSource =>
  source instanceof Object && source.scheme === "html";

/** Rules match the lowercase path and query. */
const address = () => `${location.pathname}${location.search}`.toLowerCase();
const read = (pattern: string) =>
  // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
  new RegExp(pattern, "i");
const matches = (pattern: string | undefined) =>
  pattern ? read(pattern).test(address()) : undefined;

const fromElement = (source: ElementSource) => {
  const element = document.querySelector(source.path);
  const text =
    source.attribute === "text"
      ? element?.textContent
      : element?.getAttribute(source.attribute);
  const value = text?.trim();
  const template = source.regular_expression_replace;
  if (!value || !source.regular_expression || !template) {
    return value;
  }
  const found = read(source.regular_expression).exec(value);
  let result = found ? template : "";
  for (const [index, part] of [...(found ?? [])].entries()) {
    result = result.replaceAll(`\\${index}`, () => part ?? "");
  }
  return result;
};
const fromAddress = (pattern: string | undefined, group: Source) => {
  const index = Math.trunc(Number(String(group) || "none"));
  return pattern && !Number.isNaN(index)
    ? read(pattern).exec(address())?.[index]
    : undefined;
};

export interface FoundProduct {
  group: string | null;
  id: string;
}
/** Find the product of this page from the account's rules. */
export const findProduct = (rules: ProductRules): FoundProduct | undefined => {
  const source = rules.regexp_group;
  const applies = isElementSource(source) ? matches(rules.regexp) : true;
  if (matches(rules.blacklist_regexp) || !applies) {
    return;
  }
  const id = isElementSource(source)
    ? fromElement(source)
    : fromAddress(rules.regexp, source);
  if (!id) {
    return;
  }
  const group = isElementSource(rules.product_group_group)
    ? fromElement(rules.product_group_group)
    : fromAddress(rules.product_group_regexp, rules.product_group_group);
  return { group: group ?? null, id };
};

/** The products of an event: its own list, the page's product, or its own `product_id`. */
export const productsOf = (
  attributes: Fields | null,
  rules: ProductRules
): Value[] => {
  let products = listOf(attributes?.products);
  if (products.length === 0) {
    const found = findProduct(rules);
    products = found
      ? [
          // The order of these names is part of the request.
          Object.fromEntries([
            ["product_id", found.id],
            ["product_group", found.group],
          ]),
        ]
      : [];
  }
  if (products.length === 0 && attributes?.product_id) {
    products = [without(attributes, ["products"])];
  }
  return products.filter((product) => {
    const id =
      product instanceof Object && "product_id" in product
        ? product.product_id
        : undefined;
    return id !== null && id !== "" && id !== "undefined";
  });
};
