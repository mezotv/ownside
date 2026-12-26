import type { Fields } from "@ownside/core/values";

import type { Bus } from "./bus.js";
import { HOUR, inFuture, MINUTE } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import { EVENTS } from "./events.js";
import { NAMES } from "./names.js";
import type { ShopData } from "./shop.js";
import type { Store } from "./store.js";
import type { InsiderProduct, Rules } from "./system-rules.js";

export interface CartChange {
  /** How many items were added or removed. */
  count?: number;
  /** True for added products, false for removed products. */
  increase: boolean;
}

const isIcon = (node: Node) =>
  node instanceof HTMLTitleElement ||
  (node instanceof HTMLLinkElement && node.rel.toLowerCase().includes("icon"));
// The tab talk campaign changes these, and that says nothing about the cart.
const isTitleChange = ({ addedNodes, removedNodes, target }: MutationRecord) =>
  target instanceof HTMLTitleElement ||
  (target instanceof HTMLHeadElement &&
    [...addedNodes, ...removedNodes].every((node) => isIcon(node)));

/** Keep the stored cart equal to the cart of the shop. */
export const createCart = (options: {
  bus: Bus;
  /** Keep the products of an order for a day. */
  keepsPaid: boolean;
  rules: Rules;
  shop: ShopData;
  store: Store;
}) => {
  const { bus, rules, shop, store } = options;
  const savePaid = () =>
    store.set(NAMES.paidProducts, rules("getPaidProducts"), {
      expires: options.keepsPaid ? undefined : inFuture(30 * MINUTE),
    });
  const saveList = (list: { productList: Fields[]; totalQuantity: number }) =>
    store.set(
      NAMES.cartProducts,
      { ...list },
      { expires: inFuture(12 * HOUR) }
    );
  const cart = {
    /** Count a product that the visitor added to or removed from the cart. */
    change(product: InsiderProduct, change: CartChange) {
      const list = shop.cart;
      const count = change.count ?? 1;
      const known = list.find((item) => item.id === product.id);
      if (known) {
        const quantity = Number(known.quantity) || 0;
        known.quantity = change.increase
          ? quantity + count
          : Math.min(quantity, quantity - count);
      } else {
        list.push({ ...product, quantity: count });
      }
      const productList = list.filter((item) => Number(item.quantity) > 0);
      saveList({
        productList,
        totalQuantity: productList.reduce(
          (total, item) => total + (item.id ? Number(item.quantity) : 0),
          0
        ),
      });
      bus.dispatch(EVENTS.cartCount, {
        isAddedToCart: change.increase,
        product: known ?? { ...product, quantity: count },
      });
    },
    changeAmount(value: number, increase: boolean) {
      const total = shop.cartNumber;
      const amount = increase ? total + value : Math.max(total - value, 0);
      store.set(NAMES.cartAmount, amount);
      bus.dispatch(EVENTS.cartAmount);
    },
    /** Follow changes of the cart page. */
    listen(signal: AbortSignal) {
      if (!rules("isOnCartPage")) {
        return;
      }
      let waiting: ReturnType<typeof setTimeout> | undefined;
      const compare = () => {
        const stored = shop.cartNumber;
        if (rules.amount("getTotalCartAmount") !== stored) {
          cart.saveAmount();
          bus.dispatch(EVENTS.cartAmount);
          debug(
            "Updated cart amount is: %s",
            LEVEL.debug,
            stored ? String(stored) : ""
          );
        }
      };
      const observer = new MutationObserver((records) => {
        if (!records.every((record) => isTitleChange(record))) {
          waiting ??= setTimeout(() => {
            waiting = undefined;
            compare();
          }, 1000);
        }
      });
      observer.observe(document, { childList: true, subtree: true });
      signal.addEventListener(
        "abort",
        () => {
          observer.disconnect();
          clearTimeout(waiting);
        },
        { once: true }
      );
      compare();
      cart.saveAmount();
      cart.saveCount();
    },
    reset() {
      saveList({ productList: [], totalQuantity: 0 });
      store.set(NAMES.cartAmount, 0);
      store.set(NAMES.paidProducts, []);
      store.set(NAMES.temporaryProducts, []);
    },
    saveAmount(quiet = false) {
      savePaid();
      store.set(NAMES.cartAmount, rules("getTotalCartAmount"));
      store.set(NAMES.currency, rules("getCurrency"));
      if (!quiet && !rules("isOnAfterPaymentPage")) {
        store.remove(NAMES.lastOrder);
      }
    },
    saveCount(quiet = false) {
      saveList({
        productList: rules("getPaidProducts") ?? [],
        totalQuantity: rules.amount("getCartCount"),
      });
      if (!quiet) {
        bus.dispatch(EVENTS.cartAmount);
      }
    },
    /** Store the cart or the order that the page described in its queue. */
    saveDescribed() {
      cart.saveAmount(true);
      cart.saveCount(true);
    },
  };
  return cart;
};
export type Cart = ReturnType<typeof createCart>;
