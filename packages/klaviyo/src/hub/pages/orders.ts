import { fieldsOf, listOf } from "@ownside/core/values";

import type { PageContext } from "../context.js";
import { bone, box, button, cardBone, emptyPage } from "../parts.js";
import { buildLogin } from "./login.js";
import { buildPlans, plansOf } from "./plans.js";
import { buildPastOrders, buildRecentOrders } from "./purchases.js";

/** A button that leads to the products of the store. */
export const startShopping = ({ hub }: PageContext) => {
  const { say, shop } = hub;
  const node = button(say("customerHub.products.startShopping"), {
    href: shop.startLink,
    size: "small",
    variant: "secondary",
  });
  if (shop.startLink.startsWith("/")) {
    node.setAttribute("href", shop.startLink);
  }
  return node;
};

const loading = () => box("k-body", bone(24, "50%"), cardBone(), cardBone());

export const buildOrders = (context: PageContext) => {
  const { hub, live } = context;
  const { say, session, settings, store } = hub;
  void store.get("tracking").load();
  if (session.standing !== "member") {
    if (session.standing === "recognized") {
      void store.get("profile").load();
    }
    return box(
      "k-page-pad",
      buildLogin(context, {
        label:
          settings.custom("ordersActionText") ??
          say("customerHub.auth.cta.orders"),
      })
    );
  }
  const orders = store.get("orders");
  const recent = store.get("recentOrders");
  const profile = store.get("profile");
  return live([orders, recent], () => {
    if (orders.status === "loading" || recent.status === "loading") {
      return [loading()];
    }
    if (listOf(fieldsOf(orders.data).results).length === 0) {
      return [
        emptyPage(
          "box",
          say("customerHub.orders.empty.title"),
          say("customerHub.orders.empty.description"),
          startShopping(context)
        ),
      ];
    }
    const count = store.recentOrders.length;
    return [
      box(
        "kl-hub-orders",
        count > 0
          ? box(
              `kl-hub-orders__recent${count === 1 ? " k-one-order" : ""}`,
              buildRecentOrders(context, "Orders")
            )
          : undefined,
        live([profile], () =>
          plansOf(hub).length > 0
            ? [box("kl-hub-subscriptions", buildPlans(context, "Orders"))]
            : []
        ),
        buildPastOrders(context)
      ),
    ];
  });
};
