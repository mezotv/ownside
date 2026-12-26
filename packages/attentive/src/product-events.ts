import type { Fields } from "@ownside/core/values";

import { codes } from "./sender.js";

/** Where a product event was seen. Attentive receives these codes. */
export const sources = {
  button: "b",
  facebook: "f",
  googleAnalytics: "g",
  shopify: "s",
  shopifyLiquid: "sl",
} as const;
export type EventSource = keyof typeof sources;

export interface ProductEvent extends Fields {
  source?: string;
  type: string;
}
export type ProductKind = "cart" | "productView" | "purchase";
export type SourceOrder = Partial<Record<ProductKind, readonly EventSource[]>>;

const defaults: Record<ProductKind, readonly EventSource[]> = {
  cart: ["shopifyLiquid", "shopify", "facebook", "googleAnalytics", "button"],
  productView: ["shopifyLiquid", "shopify", "facebook"],
  purchase: ["facebook", "googleAnalytics"],
};

/** The sources that may report an event type, best first. */
export const sourceOrder = (type: string, custom: SourceOrder = {}) => {
  const kinds: ProductKind[] = ["cart", "productView", "purchase"];
  const kind = kinds.find((item) => codes[item] === type);
  const order = kind ? (custom[kind] ?? defaults[kind]) : [];
  return order.map((name): string => sources[name]);
};

const unusualName = /Your Shopping Cart|undefined/iu;
const cartPath = /\/cart[^a-z]/iu;

const merge = (group: ProductEvent[], order: string[]) => {
  const rank = ({ source = "" }: ProductEvent) => {
    const index = order.indexOf(source);
    return index === -1 ? order.length : index;
  };
  const [best, ...others] = group.toSorted(
    (left, right) => rank(left) - rank(right)
  );
  if (best) {
    for (const other of others) {
      for (const [name, value] of Object.entries(other)) {
        best[name] ||= value || null;
      }
    }
  }
  return best;
};

/** Combine reports of the same product and drop those that make no sense here. */
export const combine = (events: ProductEvent[], custom?: SourceOrder) => {
  const groups = Map.groupBy(events, ({ sku, type }) =>
    JSON.stringify([sku ? String(sku) : sku, type])
  );
  return [...groups.values()]
    .map((group) => merge(group, sourceOrder(group[0]?.type ?? "", custom)))
    .filter((event) => event !== undefined)
    .filter(
      ({ name, type }) =>
        type !== codes.cart ||
        !(
          cartPath.test(location.pathname) ||
          unusualName.test(String(name ?? ""))
        )
    );
};
