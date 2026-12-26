import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";

import type { Hub, PageContext } from "../context.js";
import { box } from "../parts.js";
import {
  buildFavoritesShelf,
  buildRecommendedShelf,
  buildViewedShelf,
} from "../shelves.js";
import { blocksInOrder, buildBlock } from "./blocks.js";
import { buildSearch } from "./concierge.js";
import { buildCouponCard } from "./coupons.js";
import { buildPlans } from "./plans.js";
import { buildRecentOrders } from "./purchases.js";
import { buildReviews } from "./reviews.js";
import { buildLoyaltyCard } from "./rewards.js";

const place = "For You page";
interface Block {
  id?: string | undefined;
  type: string;
  visibility: Value;
}

/** The parts of the page in the order that merchants get when they choose none. */
const usualBlocks = (hub: Hub): Block[] => {
  const { settings } = hub;
  const known = settings.usesRecognition
    ? "LOGGED_IN_OR_IDENTIFIED"
    : "LOGGED_IN";
  return [
    { type: "recent-orders", visibility: known },
    { type: "subscriptions", visibility: known },
    { type: "loyalty", visibility: "LOGGED_IN" },
    { type: "reviews", visibility: "HIDE_ALL" },
    { type: "coupons", visibility: known },
    ...blocksInOrder(hub).map(({ name }) => ({
      id: textOf(name),
      type: "content-block",
      visibility: "ALL",
    })),
    {
      type: "recently-viewed",
      visibility: settings.can("guestHistory")
        ? "ALL"
        : "LOGGED_IN_OR_IDENTIFIED",
    },
    { type: "favorites", visibility: "ALL" },
    { type: "recommendations", visibility: "ALL" },
  ];
};

const readBlock = (item: Fields): Block => ({
  id: textOf(item.id),
  type: textOf(item.type) ?? "",
  visibility: item.visibility,
});

const shelves = new Map<string, (context: PageContext) => HTMLElement>([
  ["favorites", buildFavoritesShelf],
  ["recently-viewed", buildViewedShelf],
  ["recommendations", buildRecommendedShelf],
]);
const cards = new Map<string, (context: PageContext) => HTMLElement>([
  ["concierge", buildSearch],
  ["coupons", (context) => buildCouponCard(context)],
  ["loyalty", buildLoyaltyCard],
  ["recent-orders", (context) => buildRecentOrders(context, place)],
  ["reviews", buildReviews],
  ["subscriptions", (context) => buildPlans(context, place)],
]);

/** Whether the store and the settings have a part at all. */
const has = ({ loyalty, session, settings }: Hub, type: string) => {
  switch (type) {
    case "favorites": {
      const { visibility } = settings.section("wishlists");
      return (
        settings.can("favorites") &&
        Boolean(visibility) &&
        visibility !== "HIDE_ALL"
      );
    }
    case "loyalty": {
      return settings.isShopify && settings.isPersonal && loyalty.isEnabled;
    }
    case "recent-orders": {
      return settings.can("orders");
    }
    case "recently-viewed": {
      return (
        settings.can("history") &&
        (session.standing !== "guest" || settings.can("guestHistory"))
      );
    }
    case "recommendations": {
      return (
        settings.section("feedSettings").feedEnabled === true &&
        settings.can("recommendations")
      );
    }
    default: {
      return true;
    }
  }
};

/** The parts of the page For You, as the merchant arranged them. */
export const buildSections = (context: PageContext) => {
  const { hub, live } = context;
  const { session, settings, store } = hub;
  const { blocks } = fieldsOf(settings.section("customLayout").forYou);
  const chosen = Array.isArray(blocks)
    ? listOf(blocks).map(fieldsOf).map(readBlock)
    : undefined;
  const draw = () =>
    (chosen ?? usualBlocks(hub))
      .map(({ id, type, visibility }) => {
        if (type === "content-block") {
          return box("k-side", buildBlock(context, id ?? ""));
        }
        const isShown =
          has(hub, type) &&
          (type === "favorites" ||
            settings.isFor(visibility, session.standing));
        const shelf = isShown ? shelves.get(type) : undefined;
        const card = isShown ? cards.get(type) : undefined;
        return shelf ? shelf(context) : card && box("k-side", card(context));
      })
      .filter(isPresent);
  const root = box("k-sections");
  if (chosen) {
    void store.get("contentBlocks").load();
    root.append(...draw());
  } else {
    root.append(live([store.get("contentBlocks")], draw));
  }
  return root;
};
