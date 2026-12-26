import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";
import type { Product } from "./product-data.js";
import type { StoreData } from "./store-data.js";

interface Wanted {
  plan?: number | null;
  product: Product;
  quantity?: number;
  /** Without one, the first variant of the product goes in the cart. */
  variant: Fields | undefined;
}

/** Put a product in the cart and tell the page. Returns the text of a failure. */
export const addToCart = async (
  { events, signal, texts }: App,
  store: StoreData,
  { plan, product, quantity = 1, variant = {} }: Wanted
) => {
  const { error } = await store.add(variant, quantity, plan);
  if (error) {
    return texts.app(
      error === "sold-out" && !plan
        ? "outOfStockButtonLabel"
        : "genericErrorButtonLabel"
    );
  }
  events.emit("cart:updated", product);
  if (!signal.aborted) {
    window.dispatchEvent(new Event("cart-updated"));
  }
};
