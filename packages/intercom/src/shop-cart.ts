import { isCallable } from "@ownside/core/callable";
import { readCookie } from "@ownside/core/cookies";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Services } from "./services.js";

const cartCookie = "cart";

type Refresh = (...args: (Fields | string)[]) => void;
/** Functions of common Shopify themes that draw the cart again. */
type ShopPage = Window & {
  Shopify?: { theme?: { jsAjaxCart?: { updateView?: Refresh } } };
  ajaxCart?: { load?: Refresh };
  publish?: Refresh;
};

/** Token of the visitor's Shopify cart. */
export const cartToken = () => readCookie(cartCookie);

const changeInput = (selector: string) => {
  const input = document.querySelector(selector);
  input?.dispatchEvent(new Event("change", { bubbles: true }));
  return input !== null;
};
/** Ask the theme to read the cart again, and tell which way worked. */
const refreshTheme = (page: ShopPage) => {
  if (isCallable(page.publish) && document.querySelector("cart-drawer")) {
    page.publish("cart-update", { source: "intercom" });
    return "dawn_pubsub";
  }
  if (isCallable(page.ajaxCart?.load)) {
    page.ajaxCart.load();
    return "brooklyn_ajax_cart";
  }
  const flex = page.Shopify?.theme?.jsAjaxCart;
  if (isCallable(flex?.updateView)) {
    flex.updateView();
    return "flex_js_ajax_cart";
  }
  if (changeInput("form.cart input.ajaxcart__qty-num")) {
    return "flow_venue_qty_input";
  }
  if (changeInput("form.cart__contents input.quantity__input")) {
    return "sense_craft_qty_input";
  }
  document.dispatchEvent(new CustomEvent("cart:reload", { bubbles: true }));
  document.documentElement.dispatchEvent(
    new CustomEvent("cart:refresh", { bubbles: true })
  );
  return "generic_events";
};

/** The bot changed the visitor's Shopify cart, so show the new content. */
export const refreshCart = (
  { data, metrics }: Pick<Services, "data" | "metrics">,
  event: Fields
) => {
  if (data.features.fin_ecommerce_sync_cart !== true) {
    return;
  }
  const token = textOf(event.cartToken);
  if (!token) {
    return;
  }
  const isNewCart = event.isNewCart === true;
  if (isNewCart && !cartToken()) {
    // oxlint-disable-next-line unicorn/no-document-cookie -- Shopify themes read this cookie synchronously. Intercom sets no path either.
    document.cookie = `${cartCookie}=${encodeURIComponent(token)}`;
  }
  let branch = "theme_hook_error";
  try {
    branch = refreshTheme(window);
  } catch (error) {
    globalThis.reportError?.(error);
  }
  metrics.add(["refreshed", "shopify_cart"], {
    branch,
    is_new_cart: isNewCart,
  });
  document.dispatchEvent(
    new CustomEvent("intercom:cartUpdated", {
      detail: { cartToken: token, isNewCart },
    })
  );
};
