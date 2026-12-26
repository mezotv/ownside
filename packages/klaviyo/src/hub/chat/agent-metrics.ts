import type { Fields } from "@ownside/core/values";
import { compact } from "@ownside/core/values";

import type { Hub } from "../context.js";

const measure = (
  { chat, reporter, tracker }: Hub,
  metric: string,
  facts: Fields
) =>
  reporter.measure(
    "kservice-webchat",
    metric,
    compact({
      ...facts,
      client_id: tracker.identity.clientId,
      conversation_id: chat.ticketId,
      web_chat_source: "Customer Hub",
      web_chat_user_type: chat.userType,
    })
  );

/** Where something that the agent showed leads. */
export interface AgentLink {
  kind:
    | "coupon"
    | "loyalty"
    | "order"
    | "product"
    | "return"
    | "subscription"
    | "unknown";
  text?: string | undefined;
  url?: string | undefined;
}

/** Count where the answers of the agent lead. */
export const noteAgentLink = (hub: Hub, { kind, text, url }: AgentLink) => {
  measure(hub, "aiAgentLinkClicked", {
    link_text: text,
    link_type: kind,
    link_url: url,
  });
};

/** Count a product that the agent brought into the cart. */
export const noteAgentSale = (
  hub: Hub,
  product: string,
  variant: string,
  price: Fields[string]
) => {
  const value =
    price === null || price === undefined ? Number.NaN : Number(price);
  measure(hub, "aiAgentAddToCart", {
    attribution_source: "AI_AGENT",
    product_id: product,
    value: Number.isNaN(value) ? undefined : value,
    variant_id: variant,
  });
};

const productPage =
  /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/[^/]+/iu;
const orderPage =
  /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/account\/orders|^\/\d+\/orders\/[^/]+/iu;

/** What an address in the text of a message leads to. */
export const kindOfLink = (href: string): AgentLink["kind"] => {
  if (!URL.canParse(href, location.href)) {
    return "unknown";
  }
  const { hash, pathname } = new URL(href, location.href);
  if (/^#kl?-hub\/orders/u.test(hash)) {
    return "order";
  }
  if (productPage.test(pathname)) {
    return "product";
  }
  return orderPage.test(pathname) ? "order" : "unknown";
};
