import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { recordsOf } from "./insider-object.js";
import { NAMES } from "./names.js";
import type { Store } from "./store.js";
import { leadingNumber } from "./text.js";

/** The shop data that Insider remembers between pages. */
export const createShopData = (store: Store) => {
  const list = (name: string): Fields[] => recordsOf(store.get(name));
  return {
    get cart(): Fields[] {
      const cart = store.get(NAMES.cartProducts);
      return recordsOf(fieldsOf(cart).productList);
    },
    get cartAmount(): Value {
      return store.get(NAMES.cartAmount) || 0;
    },
    get cartNumber() {
      return leadingNumber(store.get(NAMES.cartAmount)) || 0;
    },
    get currency() {
      const currency = store.get(NAMES.currency);
      return isText(currency) ? currency : "";
    },
    get customAttributes(): Fields {
      return { ...fieldsOf(store.get(NAMES.customAttributes)) };
    },
    get paid() {
      return list(NAMES.paidProducts);
    },
    get productCategories() {
      return list(NAMES.productCategories);
    },
    get purchased() {
      return list(NAMES.purchased);
    },
    get wishlist() {
      return list(NAMES.wishlistProducts);
    },
    get wishlistAmount(): Value {
      return store.get(NAMES.wishlistAmount) || 0;
    },
  };
};
export type ShopData = ReturnType<typeof createShopData>;
