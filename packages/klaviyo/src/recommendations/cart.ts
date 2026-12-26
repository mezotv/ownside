import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isText, parseFields } from "@ownside/core/values";

import {
  isReferenceArchitecture,
  readShop,
  salesforceSite,
  tellHub,
} from "../hub/page.js";
import { readReply } from "../replies.js";
import { CartError } from "./cart-error.js";

/** Elements of common Shopify themes that show the cart. */
interface CartElement extends HTMLElement {
  getSectionsToRender?: () => { id: string }[];
  renderContents?: (reply: Fields) => void;
}
const usualSections = [
  "cart-drawer",
  "cart-icon-bubble",
  "cart-notification",
  "cart-live-region-text",
];
const marks = {
  _source_customer_hub: "true",
  _source_customer_hub_embedded_recs: "true",
};

const addToSalesforce = async (
  signal: AbortSignal,
  variant: string,
  site: string
) => {
  if (!isReferenceArchitecture()) {
    throw new CartError("Klaviyo can add products to SFRA storefronts only");
  }
  const response = await fetch(
    `/on/demandware.store/Sites-${encodeURIComponent(site)}-Site/default/Cart-AddProduct`,
    {
      body: new URLSearchParams([
        ["pid", variant],
        ["quantity", "1"],
        ["options", "[]"],
      ]),
      credentials: "same-origin",
      method: "POST",
      signal,
    }
  );
  const reply = parseFields(await readReply(response));
  if (!response.ok || !reply || reply.error === true) {
    throw new CartError("The store did not add the product");
  }
  tellHub({ items: [{ quantity: 1, variantId: variant }], type: "addtocart" });
};

/** Replace a part of the page by what the store rendered for the new cart. */
const showSection = (id: string, html: Value) => {
  const name = `shopify-section-${id}`;
  const place = document.querySelector(`#${CSS.escape(name)}`);
  const fresh = isText(html)
    ? new DOMParser()
        .parseFromString(html, "text/html")
        .querySelector(`#${CSS.escape(name)}`)
    : undefined;
  if (!place || !fresh) {
    return false;
  }
  place.replaceChildren(...fresh.childNodes);
  return true;
};

const showCart = (cart: CartElement | null, reply: Fields | undefined) => {
  if (!reply || ("sections" in reply && !isFields(reply.sections))) {
    return false;
  }
  if (cart?.renderContents) {
    cart.renderContents(reply);
    cart.classList.remove("is-empty");
    return true;
  }
  return Object.entries(fieldsOf(reply.sections))
    .map(([id, html]) => showSection(id, html))
    .some(Boolean);
};

const addToShopify = async (signal: AbortSignal, variant: string) => {
  const cart: CartElement | null = document.querySelector<HTMLElement>(
    "cart-drawer, cart-notification"
  );
  const response = await fetch(`${readShop().root ?? "/"}cart/add.js`, {
    body: JSON.stringify({
      items: [{ id: variant, properties: marks, quantity: 1 }],
      sections:
        cart?.getSectionsToRender?.().map(({ id }) => id) ?? usualSections,
      sections_url: location.pathname,
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  });
  const reply = parseFields(await readReply(response));
  if (!response.ok) {
    throw new CartError(String(reply?.description ?? response.status));
  }
  const isShown = showCart(cart, reply);
  tellHub({
    items: [{ quantity: 1, variantId: variant }],
    type: isShown ? "addtocart_v2" : "addtocart",
  });
};

/** Put one piece into the cart of the store. */
export const addToCart = (signal: AbortSignal, variant: string) => {
  const site = salesforceSite();
  return site
    ? addToSalesforce(signal, variant, site)
    : addToShopify(signal, variant);
};
