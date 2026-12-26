import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import { CartError } from "../recommendations/cart-error.js";
import type { Product, Variant } from "../recommendations/products.js";
import { noteAgentLink, noteAgentSale } from "./chat/agent-metrics.js";
import type { Hub } from "./context.js";

/** The recommendations that a product was shown with. */
export interface Selection {
  request: string | null;
  shown: string[];
  source: string | null;
}
/** Where a product was shown, as reports name it. */
export interface Origin {
  /** Such as the conversation that recommended the product. */
  more?: Fields;
  place: string;
  selection?: Selection | undefined;
}

const marks = new Map([
  ["Add to Cart Popover", ["add_to_cart_popover"]],
  ["Favorites", ["wishlist"]],
  ["Recently viewed", ["recently_viewed"]],
  ["Recommended", ["recommended"]],
  ["Shared Favorites", ["wishlist", "wishlist_share"]],
]);
const marksOf = (place: string): Fields => {
  const own = marks.get(place);
  return Object.fromEntries(
    (own ? ["add_to_cart", ...own] : []).map((name) => [
      `_source_customer_hub_${name}`,
      "true",
    ])
  );
};

const factsOf = (
  { data, id, image, link, name }: Product,
  variant: Variant | undefined,
  { more, place }: Origin
): Fields => ({
  "Image URL": image,
  Product: data,
  "Product ID": id,
  "Product Name": name,
  "Product URL": link,
  Variant: variant?.data,
  "Variant ID": variant?.id,
  "Variant Name": variant?.data.title,
  "View Source": place,
  ...more,
});

const noteContext = (
  { reporter }: Hub,
  product: Product,
  facts: Fields,
  { place, selection }: Origin,
  type: string
) => {
  const isAgent = place === "AI_AGENT";
  if (!isAgent && place !== "Recommended") {
    return;
  }
  const own = fieldsOf(product.data.recommendationMetadata);
  reporter.track("Recommendation Context", {
    ...facts,
    __platform__: true,
    event_type: type,
    product_id: product.id,
    recommendation_source:
      selection?.source ?? own.recommendationSource ?? null,
    request_id: selection?.request ?? own.requestId ?? null,
    shown_product_ids: selection?.shown ?? [],
    surface: isAgent ? "customer_agent" : "customer_hub",
    timestamp: new Date().toISOString(),
  });
};

/** Report a click on a product that the text of a message names. */
export const noteProductLink = (
  hub: Hub,
  product: Product,
  variant: Variant,
  origin: Origin
) => {
  const facts = factsOf(product, variant, origin);
  hub.reporter.track("Customer Hub Clicked Product", facts);
  noteContext(hub, product, facts, { ...origin, place: "AI_AGENT" }, "click");
};

export const noteClick = (
  hub: Hub,
  product: Product,
  variant: Variant | undefined,
  origin: Origin
) => {
  if (origin.place === "AI_AGENT") {
    noteAgentLink(hub, {
      kind: "product",
      text: product.name,
      url: product.link,
    });
  }
  const facts = factsOf(product, variant, origin);
  hub.reporter.track("Customer Hub Clicked Product", facts);
  noteContext(hub, product, facts, origin, "click");
};

const words = (hub: Hub) => {
  const { say, settings } = hub;
  return {
    added:
      settings.custom("addToCartSuccess") ??
      say("customerHub.toast.addedToCart_2"),
    failed:
      settings.custom("addToCartError") ??
      say("customerHub.toast.error.couldNotAddToCart"),
    view:
      settings.custom("viewCartAction") ?? say("customerHub.toast.viewCart"),
  };
};

/** Put one piece of a product into the cart, and tell the visitor. */
export const putInCart = async (
  hub: Hub,
  product: Product,
  variant: Variant,
  origin: Origin,
  notes: Fields = {},
  onDone?: () => void
) => {
  const { events, reporter, say, settings, shop } = hub;
  const { added, failed, view } = words(hub);
  let isShown = false;
  try {
    isShown = await shop.add([
      {
        article: product.id,
        id: variant.id,
        notes: { ...notes, ...marksOf(origin.place) },
        quantity: 1,
      },
    ]);
  } catch (error) {
    const isGone = error instanceof CartError && error.isRefusal;
    reporter.track("Customer Hub Add to Cart Failed", {
      "Product ID": product.id,
      "Variant ID": variant.id,
      "View Source": origin.place,
      ...origin.more,
      reason: isGone ? "unavailable" : "unknown",
    });
    hub.toast(
      isGone
        ? say("customerHub.toast.errorUnavailableItem_2", {
            restOfMessage: failed,
          })
        : failed,
      { icon: "bad" }
    );
    return false;
  }
  events.send({
    isShown,
    lines: [{ quantity: 1, variantId: variant.id }],
    type: "cart-added",
  });
  if (onDone) {
    onDone();
  } else if (hub.path !== "/cart") {
    hub.toast(added, {
      action:
        settings.store === "shopify"
          ? {
              onClick: () => {
                if (settings.hasCart) {
                  hub.go("/cart");
                } else {
                  location.assign(shop.cartLink);
                }
              },
              text: view,
            }
          : undefined,
      icon: "good",
    });
  }
  const facts = { $value: variant.price, ...factsOf(product, variant, origin) };
  reporter.track("Customer Hub Clicked Add to Cart", facts);
  if (origin.place === "AI_AGENT") {
    noteAgentSale(hub, product.id, variant.id, variant.price);
  }
  noteContext(hub, product, facts, origin, "cart_add");
  return true;
};
