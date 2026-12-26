import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pageLocation } from "./addresses.js";
import { inDays } from "./clock.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";
import { hasFields, isMissing } from "./text.js";

/**
 * What campaigns can say about the visitor: the last product, category and cart.
 * Some requests carry these as text, so their order matters.
 */
export const createAttributes = (site: Site) => {
  const { rules, shop, store } = site;
  const { siteUrl } = site.settings.partner;
  const defaultImage = site.settings.webPush.webPushDefaultImage;
  const stored = () => fieldsOf(store.get(NAMES.defaultAttributes));

  const category = (isFirst: boolean): Fields => {
    if (rules("isOnCategoryPage")) {
      return Object.fromEntries([
        ["last_visited_category_url", pageLocation()],
        ["last_visited_category_name", rules("getCategories")?.at(-1)],
      ]);
    }
    return isFirst ? { last_visited_category_url: siteUrl } : {};
  };
  const product = (isFirst: boolean): Fields => {
    if (rules("isOnProductPage")) {
      const seen: Fields = { ...rules("getCurrentProduct") };
      return Object.fromEntries([
        ["last_visited_product_img", seen.img || defaultImage],
        ["last_visited_product_url", seen.url || siteUrl],
        ["last_visited_product_name", seen.name],
        ["last_visited_product_id", seen.id],
        ["last_visited_product_price", seen.price || 0],
        ["last_visited_product_quantity", seen.quantity || 0],
        [
          "last_visited_category",
          Array.isArray(seen.cats) ? seen.cats.at(-1) : false,
        ],
      ]);
    }
    return isFirst
      ? {
          last_visited_product_img: defaultImage,
          last_visited_product_url: siteUrl,
        }
      : {};
  };
  const cart = (isFirst: boolean): Fields => {
    const isOrder = rules("isOnAfterPaymentPage");
    if (rules("isOnCartPage") || isOrder) {
      const last: Fields = { ...rules("getPaidProducts")?.at(-1) };
      return {
        ...Object.fromEntries([
          ["last_abandoned_product_img", last.img || defaultImage],
          ["last_abandoned_product_url", last.url || siteUrl],
          ["last_abandoned_product_name", last.name],
          ["last_purchase_amount", last.price],
          ["last_purchased_product_name", last.name],
        ]),
        ...(isOrder && { last_purchase_id: rules("getOrderId") }),
      };
    }
    return isFirst
      ? {
          last_abandoned_product_img: defaultImage,
          last_abandoned_product_url: siteUrl,
        }
      : {};
  };
  return {
    /** Everything known about the visitor, with other values on top. */
    all: (other: Fields = {}): Fields => ({
      ...stored(),
      ...Object.fromEntries(
        Object.entries(shop.customAttributes).map(([name, value]) => [
          name.startsWith("c_") ? name : `c_${name}`,
          value,
        ])
      ),
      ...other,
    }),
    save() {
      const known = stored();
      const isFirst = !hasFields(known);
      const found: Fields = {
        last_abandoned_cart_amount: rules("getTotalCartAmount"),
        search_query: rules("getSearchKeyWords"),
        ...category(isFirst),
        ...product(isFirst),
        ...cart(isFirst),
      };
      store.update(
        NAMES.defaultAttributes,
        Object.fromEntries(
          Object.entries(found).filter(([, value]) => !isMissing(value))
        ),
        inDays(365)
      );
    },
  };
};
export type Attributes = ReturnType<typeof createAttributes>;
