import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
  parseFields,
} from "@ownside/core/values";

import { readReply } from "../replies.js";

/** The answer of a Shopify store to /cart.js. */
export type Cart = Fields;

const compare = (value: number, rule: Value) => {
  const { comparator, value: limit } = fieldsOf(rule);
  switch (comparator) {
    case "<": {
      return value < Number(limit);
    }
    case ">": {
      return value > Number(limit);
    }
    default: {
      return comparator === "==" && value === Number(limit);
    }
  }
};

const productFields = new Map([
  ["brand", "vendor"],
  ["categories", "product_type"],
  ["name", "product_title"],
  ["productId", "product_id"],
]);
const hasProduct = (cart: Cart, rule: Value) => {
  const { type, value } = fieldsOf(rule);
  return listOf(cart.items).some((entry) => {
    const item = fieldsOf(entry);
    if (type === "price") {
      return (numberOf(item.price) ?? 0) / 100 === Number(value);
    }
    const field = isText(type) ? productFields.get(type) : undefined;
    return field !== undefined && String(item[field]) === String(value);
  });
};

/** One matching condition is enough. */
export const matchesCart = (cart: Cart, value: Value) => {
  const { cartItems, cartProduct, cartValue } = fieldsOf(value);
  return (
    (isFields(cartValue) &&
      compare((numberOf(cart.total_price) ?? 0) / 100, cartValue)) ||
    (isFields(cartItems) &&
      compare(numberOf(cart.item_count) ?? 0, cartItems)) ||
    (isFields(cartProduct) && hasProduct(cart, cartProduct))
  );
};

export const readCart = async (signal: AbortSignal) => {
  try {
    const response = await fetch("/cart.js", { signal });
    return response.ok ? parseFields(await readReply(response)) : undefined;
  } catch {
    // The page is not a store, or it is closing.
  }
};
