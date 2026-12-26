import { isNumber, isText } from "@ownside/core/values";

import type { Label, Scalar, Value } from "./types.js";
import { encode } from "./url.js";

export type CartItem = [
  sku: string,
  name: Value,
  category: Value,
  price: Value,
  quantity: Value,
];
export type Amount = Scalar;

/** Tell if a value is a number or text that is not empty. */
export const hasContent = (value: Value): value is Label =>
  isNumber(value) || (isText(value) && value !== "");
const isEmpty = (value: Value) => value === undefined || value === "";

const categoryText = (category: Value) => {
  if (hasContent(category)) {
    return String(category);
  }
  return Array.isArray(category) && category.length > 0
    ? JSON.stringify(category)
    : "";
};

/** The viewed product and the cart. */
export class Ecommerce {
  #view: [name: string, value: Label][] = [];
  #items: Record<string, CartItem> = {};

  setView(sku: Value, name: Value, category: Value, price: Scalar) {
    this.#view = [["_pkc", categoryText(category)]];
    if (price !== null && price !== false && !isEmpty(price)) {
      this.#view.push(["_pkp", String(price)]);
    }
    if (hasContent(sku)) {
      this.#view.push(["_pks", sku]);
    }
    if (hasContent(sku) || hasContent(name)) {
      this.#view.push(["_pkn", hasContent(name) ? name : ""]);
    }
  }

  viewParameters() {
    return this.#view
      .map(([name, value]) => `&${name}=${encode(value)}`)
      .join("");
  }

  add(sku: Value, ...details: [Value, Value, Value, Value]) {
    if (hasContent(sku)) {
      this.#items[sku] = [String(sku), ...details];
    }
  }

  remove(sku: Label) {
    const { [sku]: _removed, ...rest } = this.#items;
    this.#items = rest;
  }

  clear() {
    this.#items = {};
  }

  items() {
    return structuredClone(this.#items);
  }

  /** Parameters for an order, or for the cart when there is no order ID. */
  parameters(orderId: Label, total: Amount, amounts: Amount[]) {
    const details = ["ec_st", "ec_tx", "ec_sh", "ec_dt"]
      .map((name, index) => [name, String(amounts[index])] as const)
      .filter(([, value]) => value !== "")
      .map(([name, value]) => `&${name}=${value}`)
      .join("");
    const items = Object.values(this.#items).map(
      ([sku, name = "", category = "", price, quantity]) => [
        sku,
        name,
        category,
        isEmpty(price) ? 0 : price,
        isEmpty(quantity) ? 1 : quantity,
      ]
    );
    const order = orderId === "" ? "" : `&ec_id=${encode(orderId)}`;
    return `idgoal=0${order}&revenue=${total}${details}&ec_items=${encode(JSON.stringify(items))}`;
  }
}
