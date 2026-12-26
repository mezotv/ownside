import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { readProduct } from "../../recommendations/products.js";
import { noteProductLink } from "../basket.js";
import { buildCarousel } from "../carousel.js";
import type { Hub } from "../context.js";
import { buildGoods, readFully } from "../goods.js";
import { live } from "../live.js";
import { buildChatCoupon } from "../pages/coupons.js";
import { buildPlanCard } from "../pages/plans.js";
import { returnTarget } from "../pages/returns.js";
import { drawSteps, isBad, statusText } from "../pages/tracking.js";
import {
  box,
  button,
  card,
  carousel,
  heading,
  keepAddress,
  meter,
  paragraph,
  picture,
} from "../parts.js";
import { noteServed } from "../shelves.js";
import type { AgentLink } from "./agent-metrics.js";
import { kindOfLink, noteAgentLink } from "./agent-metrics.js";
import { buildCartCard } from "./cart-card.js";
import type { Conversation } from "./conversation.js";
import type { Message } from "./message.js";

interface Place {
  conversation: Conversation;
  hub: Hub;
  /** Whether this message has the newest cart. */
  isNewestCart: boolean;
  message: Message;
  signal: AbortSignal;
}

const factsOf = ({ conversation, message }: Place): Fields => ({
  "Conversation ID": conversation.ticketId,
  "Message ID": message.id,
});
const placeOf = ({ message }: Place) =>
  message.robot === "ai_agent" ? "AI_AGENT" : "Chat";
const noteLink = (place: Place, link: AgentLink) => {
  if (placeOf(place) === "AI_AGENT") {
    noteAgentLink(place.hub, link);
  }
};

/** Their products show no price until the store names it. */
const knowsNoPrice = new Set(["magento2", "woocommerce"]);
const readGoods = ({ hub, message }: Place) =>
  listOf(message.components.products)
    .map(fieldsOf)
    .map((product) => {
      const id = idOf(product.id).split("/").at(-1) ?? "";
      return readProduct({
        id,
        imageUrl: product.imageUrl,
        link: product.url,
        name: product.title,
        recommendationMetadata: product.recommendationMetadata,
        variantId: product.variantId,
        variants: [
          {
            ...(knowsNoPrice.has(hub.settings.store)
              ? { price: null }
              : { currency: "USD", price: 0 }),
            id: idOf(product.variantId ?? product.id),
            title: product.title,
          },
        ],
      });
    });

/** Report a link in the text of a message. It can lead to a product of the message. */
export const followLink = (place: Place, link: HTMLAnchorElement) => {
  const { hub } = place;
  const product = readGoods(place).find((item) => item.link === link.href);
  noteLink(place, {
    kind: product ? "product" : kindOfLink(link.href),
    text: link.textContent,
    url: link.href,
  });
  if (!product) {
    return;
  }
  const own = fieldsOf(product.data.recommendationMetadata);
  const { variants } = readProduct({
    ...product.data,
    ...fieldsOf(readFully(hub, product).data),
  });
  const variant =
    variants.find(({ data }) => data.availableForSale) ?? variants[0];
  if (variant) {
    noteProductLink(hub, product, variant, {
      more: factsOf(place),
      place: placeOf(place),
      selection: {
        request: textOf(own.requestId) ?? null,
        shown: [],
        source: textOf(own.recommendationSource) ?? null,
      },
    });
  }
};

const drawGoods = (place: Place) => {
  const { hub, message, signal } = place;
  const products = listOf(message.components.products).map(fieldsOf);
  const items = readGoods(place);
  if (items.length === 0) {
    return;
  }
  if (message.robot === "ai_agent") {
    const [first] = products;
    const metadata = fieldsOf(first?.recommendationMetadata);
    noteServed(
      hub,
      {
        request: textOf(metadata.requestId) ?? null,
        shown: items.map(({ id }) => id),
        source: textOf(metadata.recommendationSource) ?? null,
      },
      { key: `message ${message.id}`, surface: "customer_agent" }
    );
  }
  const { controls, track } = buildCarousel(
    hub.say,
    signal,
    items.map((product) =>
      buildGoods(hub, signal, product, {
        className: "k-order",
        isCard: true,
        layout: "horizontal",
        origin: { more: factsOf(place), place: placeOf(place) },
        reads: true,
      })
    )
  );
  return box("k-stack k-gap-12", track, controls);
};

/** What the agent tells about an order. */
const drawOrder = ({ hub }: Place, order: Fields, action: Child) => {
  const { say } = hub;
  const status = textOf(order.orderStatus) ?? "";
  const image = textOf(order.imageUrl);
  return card(
    [
      box(
        "k-pad k-stack k-gap-12",
        box(
          "k-row k-gap-12 k-card-line",
          box(
            "k-grow",
            heading(5, say(statusText(status, order.sourceName === "pos")), {
              className: isBad(status) ? "k-negative" : "k-positive",
            }),
            paragraph(
              "normal",
              say("customerHub.order.name", { orderName: order.orderName })
            ),
            paragraph(
              "small",
              say("customerHub.orders.card.itemCount", {
                count: numberOf(order.itemCount) ?? 0,
              })
            )
          ),
          image ? picture(image, "", "k-chat-picture") : undefined
        ),
        drawSteps(hub, status, order),
        action
      ),
    ],
    { className: "k-order" }
  );
};

const viewOrder = (place: Place, order: Fields) => {
  const { hub } = place;
  const id = idOf(order.orderId);
  const target = `/#k-hub/orders/${encodeURIComponent(id)}`;
  const node = button(hub.say("customerHub.order.button.viewOrder_U4zMp"), {
    href: location.origin + target,
    isFull: true,
    onClick: () => {
      hub.reporter.track("Customer Hub Clicked View Order", {
        "Order ID": id,
        "Order Name": order.orderName,
        "View Source": placeOf(place),
        ...factsOf(place),
      });
      noteLink(place, {
        kind: "order",
        text: textOf(order.orderName),
        url: target,
      });
    },
    variant: "secondary",
  });
  node.setAttribute("href", target);
  return node;
};

const startReturn = (place: Place, order: Fields) => {
  const { hub, signal } = place;
  const data = {
    customerEmail: hub.store.profile.email,
    id: order.orderId,
    orderName: order.orderName,
    sourceName: order.sourceName,
  };
  return (
    returnTarget(hub, signal, textOf(order.orderStatus) ?? "", data, () =>
      noteLink(place, { kind: "return", text: textOf(order.orderName) })
    ) ?? viewOrder(place, order)
  );
};

const drawPlan = (place: Place, plan: Fields) => {
  const { hub } = place;
  const id = idOf(plan.subscriptionId);
  if (listOf(plan.subscriptionLines).length === 0) {
    return;
  }
  return buildPlanCard(hub, plan, {
    action: button(
      hub.say("customerHub.subscriptions.chat.button.viewSubscription_q7m2x"),
      {
        isFull: true,
        onClick: () => {
          noteLink(place, {
            kind: "subscription",
            text: textOf(
              fieldsOf(listOf(plan.subscriptionLines)[0]).productTitle
            ),
          });
          hub.go(`/subscriptions/${id}`);
        },
        variant: "secondary",
      }
    ),
    className: "k-order",
    place: placeOf(place),
  });
};

const drawLoyalty = (place: Place, data: Fields) => {
  const { say } = place.hub;
  const points = numberOf(data.pointsBalance);
  const target = textOf(data.loyaltyProgramUrl);
  if (points === undefined) {
    return;
  }
  const best = textOf(data.bestReward) ?? textOf(data.bestRewardName);
  const next = textOf(data.nextRewardName);
  const summary = () => {
    if (best) {
      return say("customerHub.loyalty.card.redeemNow_x2y3z", { reward: best });
    }
    if (next) {
      return say("customerHub.loyalty.card.pointsAway_a4b5c", {
        points: numberOf(data.pointsToNextReward) ?? 0,
        reward: next,
      });
    }
    return points === 0
      ? say("customerHub.loyalty.card.startEarning_d6e7f")
      : undefined;
  };
  const text = summary();
  const share = numberOf(data.rewardProgressPercent);
  const content = card(
    [
      box(
        "k-pad k-stack k-gap-4",
        heading(
          3,
          say("customerHub.loyalty.card.pointsBalance_a1b2c", { points })
        ),
        text
          ? paragraph("small", text, { className: "k-secondary" })
          : undefined,
        share === undefined
          ? undefined
          : box("k-meter-row", meter(share, text ?? ""))
      ),
    ],
    { className: "k-points-card" }
  );
  if (!target) {
    return content;
  }
  const node = element("a", { class: "k-loyalty-link", href: target }, content);
  keepAddress(node, target);
  node.addEventListener("click", () =>
    noteLink(place, { kind: "loyalty", text: target, url: target })
  );
  return node;
};

/** The cards that belong to a message. */
export const drawOffers = (place: Place): Child[] => {
  const { hub, message, signal } = place;
  const { components } = message;
  const list = (name: string) => listOf(components[name]).map(fieldsOf);
  const wide = (orders: Fields[]) =>
    orders.map((order) => drawOrder(place, order, viewOrder(place, order)));
  const returns =
    hub.settings.section("returns").returnsSettingsOption === "HIDDEN"
      ? []
      : list("orderReturns");
  const plans = list("subscriptions").map((plan) => drawPlan(place, plan));
  return [
    drawGoods(place),
    returns.length > 0
      ? live(signal, [hub.store.get("profile")], (own) => [
          carousel(
            returns.map((order) =>
              drawOrder(
                place,
                order,
                startReturn({ ...place, signal: own }, order)
              )
            )
          ),
        ])
      : undefined,
    ...wide(list("editOrders")),
    ...wide(list("orderTracking")),
    plans.some(isPresent) ? carousel(plans) : undefined,
    ...list("discountsCoupons").map((coupon) =>
      buildChatCoupon(hub, signal, coupon, factsOf(place), (text) =>
        noteLink(place, { kind: "coupon", text })
      )
    ),
    components.loyaltyCard
      ? drawLoyalty(place, fieldsOf(components.loyaltyCard))
      : undefined,
    components.cartCard
      ? buildCartCard(place, fieldsOf(fieldsOf(components.cartCard).cart))
      : undefined,
  ];
};
