import { buildMenu } from "../chat/menu.js";
import type { PageContext } from "../context.js";
import { box } from "../parts.js";
import type { Route } from "../routes.js";
import type { HubSettings } from "../settings.js";
import { buildCart } from "./cart.js";
import { buildChat } from "./chat.js";
import { buildCodePage } from "./code.js";
import { buildConsent } from "./consent.js";
import { buildCoupon, buildCoupons } from "./coupons.js";
import { buildEdit } from "./edit.js";
import { buildFaq } from "./faq.js";
import { buildHome } from "./home.js";
import {
  buildFavoritesPage,
  buildRecommendedPage,
  buildSharedPage,
  buildViewedPage,
} from "./lists.js";
import { buildLogin } from "./login.js";
import { buildIssue, buildItems, buildNote } from "./order-help.js";
import { buildOrder } from "./order.js";
import { buildOrders } from "./orders.js";
import { buildPlan } from "./plan.js";
import { buildProfile } from "./profile.js";
import { buildReview } from "./reviews.js";
import { buildRedeem, buildRewards } from "./rewards.js";

const buildLoginPage = (context: PageContext) =>
  box(
    "",
    buildLogin(context, {
      label: context.hub.say("customerHub.auth.cta.authPage"),
    })
  );
const buildRedirect = ({ hub }: PageContext) => {
  queueMicrotask(() => hub.replace("/favorites"));
  return box("");
};

const homeRoutes: Route[] = [
  { draw: buildHome, hidesBack: true, pattern: "/", tabs: true },
];

const chatRoute = (settings: HubSettings): Route => ({
  backTo: settings.hasFaq ? "/faq" : "/",
  draw: buildChat,
  hidesBack: !settings.hasFaq,
  menu: buildMenu,
  pattern: "/chat",
  tabs: true,
});

const faqRoutes: Route[] = [
  { draw: buildFaq, hidesBack: true, pattern: "/faq", tabs: true },
];

const helpRoutes = (settings: HubSettings): Route[] =>
  settings.can("orderHelp")
    ? [
        {
          draw: buildIssue,
          isPrivate: true,
          parents: ["/orders/:order"],
          pattern: "/orderHelp-issue",
        },
        {
          draw: buildItems,
          isPrivate: true,
          parents: ["/orderHelp-issue"],
          pattern: "/orderHelp-items",
        },
        {
          draw: buildNote,
          isPrivate: true,
          parents: ["/orderHelp-items"],
          pattern: "/orderHelp-form",
        },
      ]
    : [];

const cartRoutes = (settings: HubSettings): Route[] => {
  if (settings.hasCartIn("hub")) {
    return [{ draw: buildCart, hidesBack: true, pattern: "/cart", tabs: true }];
  }
  return settings.hasCartIn("drawer")
    ? [{ draw: buildCart, parents: ["/"], pattern: "/cart" }]
    : [];
};

const orderRoutes = (settings: HubSettings): Route[] => [
  ...(settings.can("orders")
    ? [
        {
          draw: buildOrders,
          hidesBack: true,
          pattern: "/orders",
          tabs: true,
        },
        {
          draw: buildOrder,
          isPrivate: true,
          parents: ["/orders", "/"],
          pattern: "/orders/:order",
          title: "customerHub.order.summary.pageTitle" as const,
        },
      ]
    : []),
  ...(settings.can("subscriptions")
    ? [
        {
          draw: buildPlan,
          isPrivate: true,
          parents: ["/orders", "/", "/orders/:order"],
          pattern: "/subscriptions/:subscription",
          title: "customerHub.subscriptions.manage.pageTitle" as const,
        },
      ]
    : []),
];

const productRoutes = (settings: HubSettings): Route[] => {
  const parents = ["/"];
  const routes: Route[] = [];
  if (settings.can("history")) {
    routes.push({
      draw: buildViewedPage,
      parents,
      pattern: "/recently-viewed",
    });
  }
  if (settings.can("favorites")) {
    routes.push(
      { draw: buildFavoritesPage, parents, pattern: "/favorites" },
      {
        draw: buildSharedPage,
        hidesBack: true,
        pattern: "/favorites/shared/:token",
      },
      { draw: buildRedirect, pattern: "/wishlist" }
    );
  }
  if (settings.can("recommendations")) {
    routes.push({
      draw: buildRecommendedPage,
      parents,
      pattern: "/recommended-products",
    });
  }
  return routes;
};

const rewardRoutes = (settings: HubSettings): Route[] => [
  { draw: buildCoupons, parents: ["/", "/rewards"], pattern: "/coupons" },
  { draw: buildCoupon, parents: ["/coupons"], pattern: "/coupons/:code" },
  ...(settings.can("rewards")
    ? [
        { draw: buildRewards, parents: ["/"], pattern: "/rewards" },
        {
          draw: buildRedeem,
          parents: ["/rewards"],
          pattern: "/rewards/redeem/:reward",
        },
      ]
    : []),
];

const profileRoutes = (settings: HubSettings): Route[] => [
  { draw: buildProfile, hidesBack: true, pattern: "/profile", tabs: true },
  ...(settings.can("profileEdit")
    ? [
        {
          draw: buildEdit,
          isPrivate: true,
          parents: ["/profile"],
          pattern: "/profile/edit",
        },
      ]
    : []),
  { draw: buildLoginPage, pattern: "/auth" },
  {
    draw: buildConsent,
    hidesBack: true,
    isPrivate: true,
    parents: ["/profile"],
    pattern: "/sms-consent",
  },
];

/** Every page that a hub with these settings has. */
export const listRoutes = (settings: HubSettings): Route[] => [
  ...homeRoutes,
  chatRoute(settings),
  ...faqRoutes,
  ...orderRoutes(settings),
  ...helpRoutes(settings),
  ...cartRoutes(settings),
  ...productRoutes(settings),
  ...rewardRoutes(settings),
  {
    draw: buildReview,
    isPrivate: true,
    parents: ["/"],
    pattern: "/reviews/:key",
  },
  ...profileRoutes(settings),
  {
    draw: buildCodePage,
    isSteady: true,
    parents: ["/"],
    pattern: "/checkOTP",
  },
];
