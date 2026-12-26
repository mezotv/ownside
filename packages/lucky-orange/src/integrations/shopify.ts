import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { writeStorage } from "@ownside/core/storage";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { IntegrationContext } from "./context.js";

const cartDelay = 1000;
const pages = [
  ["Ordered", ["thank_you", "/orders", "_orders", "-orders"]],
  ["Searched", ["search"]],
  ["Cart Viewed", ["cart"]],
  ["Product Viewed", ["products"]],
] as const;

export interface ShopifyGlobal {
  Shop?: object;
  customerPrivacy?: { userCanBeTracked: () => boolean };
  loadFeatures?: (
    features: { name: string; version: string }[],
    done: (error?: Error) => void
  ) => void;
}
interface Globals extends Window {
  Shopify?: ShopifyGlobal;
}
export const shopify = () => {
  const host: Globals = window;
  return host.Shopify;
};

const readCart = async (signal: AbortSignal) => {
  const response = await quietly(
    fetch("/cart.js", { referrerPolicy: "no-referrer", signal })
  );
  const cart = parseFields(await response?.text());
  return (
    cart && {
      currency: cart.currency,
      items: listOf(cart.items)
        .map(fieldsOf)
        .map(({ id, image, price, quantity, sku, title }) => ({
          id,
          image,
          name: title,
          price,
          quantity,
          sku,
        })),
      total: cart.total_price,
    }
  );
};

/** Report what shoppers do in a Shopify store. */
export const linkShopify = ({ about, events, signal }: IntegrationContext) => {
  if (!shopify()) {
    return;
  }
  writeStorage(
    "sessionStorage",
    "trackEvents",
    JSON.stringify(about.trackEvents)
  );
  const track = (name: string, meta: Fields = {}) =>
    events.track(name, meta, { namespace: "shopify" });
  /** The cart changes a moment after the click. */
  const trackCart = (name: string) =>
    later(signal, cartDelay, async () => {
      const cart = await quietly(readCart(signal));
      if (cart && !signal.aborted) {
        track(name, { cart });
      }
    });
  const listen = (
    selector: string,
    name: string,
    accepts: (target: Element) => boolean = () => true
  ) => {
    for (const element of document.querySelectorAll(selector)) {
      element.addEventListener(
        "click",
        ({ target }) => {
          if (target instanceof Element && accepts(target)) {
            trackCart(name);
          }
        },
        { capture: true, passive: true, signal }
      );
    }
  };
  const contents = fieldsOf(about.trackCartContents);
  if (contents.active) {
    if (!about.useWebPixel) {
      const selectors = listOf(contents.addToCartSelectors).flatMap(
        (item) => textOf(item) || []
      );
      if (selectors.length > 0) {
        listen(selectors.join(","), "Cart Item Added");
      }
      listen('form[action="/cart/add"]', "Cart Item Added", (target) =>
        Boolean(target.closest('button[type="submit"], input[type="submit"]'))
      );
    }
    listen('form[action="/cart"]', "Cart Updated", (target) =>
      Boolean(target.closest("a, input"))
    );
  }
  if (about.trackEvents && !about.useWebPixel) {
    for (const [name, parts] of pages) {
      for (const part of parts) {
        if (document.URL.includes(part)) {
          track(name);
        }
      }
    }
  }
};

/**
 * Shopify asks shoppers for consent itself. Its consent API loads later, so nothing is
 * allowed until that API says so. A later refusal withdraws the consent again.
 */
export const followShopifyConsent = (
  signal: AbortSignal,
  decide: (consented: boolean) => void
) => {
  let isAllowed = false;
  const check = () => {
    const allowed = shopify()?.customerPrivacy?.userCanBeTracked() === true;
    if (!signal.aborted && allowed !== isAllowed) {
      isAllowed = allowed;
      decide(allowed);
    }
  };
  for (const name of ["trackingConsentAccepted", "visitorConsentCollected"]) {
    document.addEventListener(name, check, { signal });
  }
  const load = () => {
    shopify()?.loadFeatures?.(
      [{ name: "consent-tracking-api", version: "0.1" }],
      (failure) => {
        if (!failure) {
          check();
        }
      }
    );
    check();
  };
  if (shopify()?.loadFeatures || document.readyState === "complete") {
    load();
  } else {
    // The scripts of the store can run after this one.
    window.addEventListener("load", load, { once: true, signal });
  }
};
