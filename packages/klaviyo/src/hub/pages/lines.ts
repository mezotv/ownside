import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import type { Hub, PageContext } from "../context.js";
import { linkTo, readFully } from "../goods.js";
import { box, chip, paragraph, picture, plainButton } from "../parts.js";

/** Apps whose subscriptions are named on the lines of an order. */
const planApps = new Set([
  "custom_subscriptions",
  "ordergroove",
  "recharge",
  "shopify_orders",
  "skio",
]);

const drawManage = (hub: Hub, line: Fields) => {
  const address = textOf(
    fieldsOf(hub.store.profile.subscriptionLink).subscriptionUrl
  );
  if (!address) {
    return;
  }
  const text = hub.say("customerHub.order.button.manageSubscription");
  const id = idOf(line.subscriptionId);
  return id
    ? plainButton([text], () => hub.go(`/subscriptions/${id}`), {
        className: "k-underlined",
      })
    : linkTo(address, [text], { class: "kl-hub-link" });
};

const noteClick = (hub: Hub, line: Fields, product: Fields) => {
  const variant = listOf(product.variants)
    .map(fieldsOf)
    .find(({ id }) => idOf(id) === idOf(line.variantId));
  hub.reporter.track("Customer Hub Clicked Order Line Item", {
    $value: variant?.price,
    "Image URL": product.imageUrl,
    Product: product,
    "Product ID": product.id,
    "Product Name": product.name,
    "Product URL": product.link,
    Variant: variant,
    "Variant ID": variant?.id,
    "Variant Name": variant?.title,
    "View Source": "Order",
  });
};

/** A line of an order: what was bought, how much of it and for which price. */
export const buildLine = (
  { hub, live }: PageContext,
  line: Fields,
  quantity = numberOf(line.currentQuantity) ?? numberOf(line.quantity)
) => {
  const { settings, shop, store } = hub;
  const target = shop.productLink(textOf(line.productUrl) ?? "") || undefined;
  const product = readFully(hub, {
    id: idOf(line.productId),
    link: textOf(line.productUrl),
  });
  void product.load();
  const plan = textOf(fieldsOf(line.sellingPlan).name);
  const name = linkTo(
    target,
    [
      hub.say("customerHub.order.quantity", {
        count: quantity,
        itemName: line.name,
      }),
    ],
    { class: "kl-hub-link k-quiet" },
    () => {
      if (isFields(product.data)) {
        noteClick(hub, line, product.data);
      }
    }
  );
  return box(
    "k-line",
    linkTo(target, [picture(textOf(line.imageUrl), "", "k-picture")], {
      tabindex: -1,
    }),
    box(
      "k-grow",
      paragraph("large", [
        name,
        " ",
        plan && settings.isPersonal
          ? live([store.get("profile")], () =>
              planApps.has(
                textOf(fieldsOf(store.profile.subscriptionLink).responseType) ??
                  ""
              )
                ? [chip(plan)]
                : []
            )
          : undefined,
      ]),
      paragraph(
        "normal",
        hub.formatMoney(Number(line.price), line.currencyCode),
        { className: "kl-hub-price" }
      ),
      plan && settings.isPersonal
        ? live([store.get("profile")], () => [drawManage(hub, line)])
        : undefined
    )
  );
};

export const buildLineList = (items: HTMLElement[]) =>
  element(
    "ul",
    { class: "kl-hub-list k-lines-list" },
    ...items.map((item) =>
      element("li", { class: "kl-hub-list-item k-plain-item" }, item)
    )
  );
