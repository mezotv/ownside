import { compact, fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { currentHandle, shopPage } from "./shop-page.js";
import type { StoreData } from "./store-data.js";

const isStale = () => {
  const handle = currentHandle();
  return handle !== undefined && handle !== shopPage().product?.handle;
};

/**
 * Name the product of this page for the assistant. A store that changes pages without
 * loading them can leave the data of an earlier product behind, so look that up.
 */
export const createPageProduct = (store: StoreData) => {
  const found = new Map<string, Fields>();
  return {
    current(): Fields | undefined {
      const { product } = shopPage();
      if (!product) {
        return;
      }
      const page = {
        productId: String(product.id),
        variantId: String(product.variantId),
      };
      if (!isStale()) {
        return page;
      }
      const real = found.get(currentHandle() ?? "");
      if (!real || String(real.id) === page.productId) {
        return real && page;
      }
      const variant = new URLSearchParams(window.location.search).get(
        "variant"
      );
      const isKnown = listOf(real.variants)
        .map(fieldsOf)
        .some(({ id }) => String(id) === variant);
      return compact({
        productId: String(real.id),
        variantId: isKnown ? variant : undefined,
      });
    },
    /** Look up the product before the visitor writes. */
    async prepare() {
      const handle = currentHandle();
      if (!shopPage().product || !isStale() || handle === undefined) {
        return;
      }
      const product = await store.currentProduct();
      if (textOf(product?.title)) {
        found.set(handle, product ?? {});
      }
    },
  };
};
