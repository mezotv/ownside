import type { Fields } from "@ownside/core/values";

import type { EventSender, InsiderEvent } from "./events-api.js";
import { EVENTS } from "./events.js";
import { decodeName } from "./products.js";
import type { Site } from "./site.js";
import { hasFields, isMissing, leadingNumber } from "./text.js";

const required = ["id", "name", "price", "url", "img", "quantity"];

const isComplete = (product: Fields) =>
  required.every((name) => !isMissing(product[name]));

/** Tell Insider when the cart, the wishlist or the account of the visitor changes. */
export const followShop = (site: Site, events: EventSender) => {
  const { bus, currencies, rules, session, shop, signal } = site;
  const cleared = (name: string): InsiderEvent => ({
    event_name: name,
    event_params: { sid: session.id },
  });
  const describe = (name: string, product: Fields): InsiderEvent => {
    const currency = String(rules("getCurrency") ?? "");
    const original = leadingNumber(product.originalPrice);
    return {
      event_name: name,
      event_params: {
        co: product.color,
        cu: currencies.preferred,
        groupcode: product.groupcode,
        na: name.includes("wishlist") ? product.name : decodeName(product.name),
        nc_cu: currency,
        nc_up: product.originalPrice,
        nc_usp: product.notConvertedPrice || product.price,
        pid: product.id,
        piu: product.img,
        qu: product.quantity,
        si: product.size,
        sid: session.id,
        st: product.stock,
        ta: product.taxonomy || product.cats || [],
        up: Number(
          currencies
            .convert(original, currency, currencies.preferred)
            .toFixed(2)
        ),
        url: product.url,
        usp: product.price,
        ...(hasFields(product.custom) && { custom: product.custom }),
      },
    };
  };

  bus.on<{ isAddedToCart: boolean; product: Fields }>(
    signal,
    EVENTS.cartCount,
    ({ isAddedToCart: isAdded, product }) => {
      if (isComplete(product)) {
        const name = isAdded ? "item_added_to_cart" : "item_removed_from_cart";
        events.send(
          [
            describe(name, product),
            ...(!isAdded && shop.cart.length === 0
              ? [cleared("cart_cleared")]
              : []),
          ],
          true
        );
      }
    }
  );
  bus.on<{ operation: string; product: Fields }>(
    signal,
    EVENTS.wishlistCount,
    ({ operation, product }) => {
      if (isComplete(product)) {
        const isAdded = operation === "added";
        events.send([
          describe(
            isAdded ? "item_added_to_wishlist" : "item_removed_from_wishlist",
            product
          ),
          ...(!isAdded && shop.wishlist.length === 0
            ? [cleared("wishlist_cleared")]
            : []),
        ]);
      }
    }
  );
  const empty = [
    ...(rules("isOnCartPage") && shop.cart.length === 0
      ? [cleared("cart_cleared")]
      : []),
    ...(rules("isOnWishlistPage") && shop.wishlist.length === 0
      ? [cleared("wishlist_cleared")]
      : []),
  ];
  if (empty.length > 0) {
    events.send(empty);
  }
};

/** Count a registration once Insider knows who the visitor is. */
export const followRegistration = (site: Site, events: EventSender) => {
  if (site.rules("isOnRegSuccessPage")) {
    site.bus.on(site.signal, EVENTS.registered, () =>
      events.send([{ event_name: "sign_up_confirmation" }])
    );
  }
};
