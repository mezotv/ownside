import type { Hub } from "./context.js";
import { Query } from "./queries.js";
import type { Cart } from "./shops/shop.js";

const carts = new WeakMap<Hub, Query<Cart>>();

/** The cart of the store, shared by all parts of the hub. */
export const cartOf = (hub: Hub) => {
  const query = carts.get(hub) ?? new Query(() => hub.shop.readCart());
  carts.set(hub, query);
  return query;
};
