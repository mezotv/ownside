import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { updateShopContext } from "../shop.js";
import type { Shop } from "./shop.js";

const describe = (product: Fields, handle: string): Fields => ({
  id: idOf(product.id) || handle,
  imageUrl: textOf(product.imageUrl) ?? "",
  link: textOf(product.link) || `/products/${handle}`,
  name: textOf(product.name) ?? "",
  options: product.options,
  variants: listOf(product.variants)
    .map(fieldsOf)
    .map((variant) => ({
      availableForSale: variant.availableForSale !== false,
      currency: textOf(variant.currency) || "USD",
      id: idOf(variant.id) || handle,
      imageUrl: textOf(variant.imageUrl) || null,
      price: String(variant.price || ""),
      selectedOptions: variant.selectedOptions,
      title: textOf(variant.title) ?? "",
    })),
});

/** Tell the hub about the product that the page of a headless store shows. */
export const showProduct = async (shop: Shop, handle: string) => {
  updateShopContext({ activeProduct: null });
  try {
    const found = await shop.readProduct(`/products/${handle}`);
    if (!found) {
      return null;
    }
    const activeProduct = describe(found, handle);
    updateShopContext({ activeProduct });
    return activeProduct;
  } catch {
    return null;
  }
};
