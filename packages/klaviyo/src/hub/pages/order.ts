import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { infoCard, lastDigits, paidWith } from "../cards.js";
import type { Hub, PageContext } from "../context.js";
import type { TextName } from "../english.js";
import { linkTo } from "../goods.js";
import { box, button, cover, heading, paragraph } from "../parts.js";
import type { Purchase } from "../shops/shop.js";
import { holding } from "./kit.js";
import { buildLine, buildLineList } from "./lines.js";
import { action, noteOrder, outside, returnTarget } from "./returns.js";
import {
  drawSteps,
  linesOf,
  presentLines,
  readTracking,
  statusText,
  trackingOf,
} from "./tracking.js";

const day = { day: "numeric", month: "long", year: "numeric" } as const;
const weekday = { day: "numeric", month: "short", weekday: "long" } as const;

/** Lines that the store still sells. */
const canReturn = ({
  availableForSale,
  productId,
  productStatus,
  variantId,
}: Fields) =>
  availableForSale === true &&
  Boolean(idOf(productId) || idOf(variantId)) &&
  (!productStatus || productStatus === "ACTIVE");

const toPurchase = (line: Fields): Purchase => ({
  article: idOf(line.productId),
  id: idOf(line.variantId),
  notes: { _source_customer_hub_buy_it_again: "true" },
  quantity: numberOf(line.quantity) ?? 1,
});

const noteAgain = (hub: Hub, lines: Fields[]) => {
  for (const line of lines) {
    hub.reporter.track("Customer Hub Clicked Add to Cart", {
      $value: line.price,
      "Image URL": line.imageUrl,
      Product: line,
      "Product ID": line.productId,
      "Product Name": line.name,
      "Product URL": line.productUrl,
      "Variant ID": line.variantId,
      "View Source": "Buy Again",
      unique_id: `${idOf(line.id)}-${Date.now()}`,
    });
  }
};

/** Put everything from the order into the cart again. */
const buyAgain = async (hub: Hub, lines: Fields[]) => {
  const { say, settings, shop } = hub;
  const purchases = lines.map(toPurchase);
  const fail = () =>
    hub.toast(
      settings.custom("addToCartError") ??
        say("customerHub.toast.error.couldNotAddToCart"),
      { icon: "bad" }
    );
  if (settings.store === "sfcc") {
    const target = shop.againLink(purchases);
    if (target === "#") {
      fail();
      return;
    }
    noteAgain(hub, lines);
    location.assign(target);
    return;
  }
  try {
    await shop.clearCart();
    await shop.add(purchases);
  } catch {
    fail();
    return;
  }
  noteAgain(hub, lines);
  if (settings.store !== "shopify") {
    hub.toast(
      settings.custom("addToCartSuccess") ??
        say("customerHub.toast.addedToCart_2"),
      { icon: "good" }
    );
    return;
  }
  try {
    const { token } = await shop.readCart();
    location.assign(`/checkouts/cn/${token}`);
  } catch {
    hub.toast(say("customerHub.toast.error.generic"), { icon: "bad" });
  }
};

/** Shopify has returns of its own on the page of the order. */
const buildShopifyReturn = (hub: Hub, order: Fields) => {
  const { say, session, settings, shop } = hub;
  const store = idOf(settings.data.storeId);
  if (
    session.standing !== "member" ||
    settings.store !== "shopify" ||
    order.withdrawalEligible !== true ||
    settings.section("general").defaultReturnsEnabled === false ||
    settings.section("returns").enabled === true ||
    !store
  ) {
    return;
  }
  return outside(
    settings.custom("returnActionText") ??
      say("customerHub.order.button.shopifyReturn_R2vLp"),
    shop.orderLink(store, idOf(order.id)),
    () => noteOrder(hub, "Customer Hub Clicked Shopify Return", order)
  );
};

interface Gorgias {
  init: () => Promise<void>;
  isBusinessHours?: () => boolean;
  open: () => void;
}
type Host = Window & { GorgiasChat?: Gorgias };

const buildHelpLink = (hub: Hub, order: Fields) => {
  const { externalLink } = hub.settings.section("helpSettings");
  const address = textOf(fieldsOf(externalLink).url);
  return address
    ? outside(
        hub.say("customerHub.order.button.getHelp"),
        address.replaceAll("{order_id}", encodeURIComponent(idOf(order.id))),
        () => noteOrder(hub, "Customer Hub Clicked External Help url", order)
      )
    : undefined;
};

/** The chat of Gorgias, when the page has it. Until it is ready a link stands in. */
const buildGorgias = (hub: Hub, signal: AbortSignal, order: Fields) => {
  const host: Host = window;
  const { GorgiasChat: chat } = host;
  const node = box("k-contents");
  const fallback = buildHelpLink(hub, order);
  if (fallback) {
    node.append(fallback);
  }
  const show = async () => {
    try {
      await chat?.init();
    } catch {
      return;
    }
    if (!chat || signal.aborted) {
      return;
    }
    const isStaffed = chat.isBusinessHours?.() ?? true;
    node.replaceChildren(
      action(
        hub.say(
          isStaffed
            ? "customerHub.order.button.gorgias.chatWithUs"
            : "customerHub.order.button.gorgias.leaveAMessage"
        ),
        {
          onClick: () => {
            noteOrder(hub, "Customer Hub Clicked Gorgias Chat Get Help", order);
            chat.open();
            hub.close();
          },
        }
      )
    );
  };
  void show();
  return node;
};

const buildHelp = (hub: Hub, signal: AbortSignal, order: Fields) => {
  const { say, session, settings } = hub;
  switch (settings.section("helpSettings").helpSettingsOption) {
    case "inbox": {
      return session.token
        ? action(say("customerHub.order.button.getHelp"), {
            onClick: () => {
              noteOrder(hub, "Customer Hub Clicked Get Help Flow", order);
              hub.go("/orderHelp-issue", { order });
            },
          })
        : undefined;
    }
    case "externalUrl": {
      return buildHelpLink(hub, order);
    }
    case "gorgias": {
      return buildGorgias(hub, signal, order);
    }
    default: {
      break;
    }
  }
};

interface Portion {
  line: Fields;
  quantity: number | undefined;
}
/** The lines that a part of an order names, with how much of each it holds. */
const readPortions = (value: Value, lines: Map<string, Fields>): Portion[] =>
  listOf(value).flatMap((item) => {
    const portion = isFields(item) ? item : { lineItemId: item };
    const line = lines.get(idOf(portion.lineItemId));
    return line
      ? [
          {
            line,
            quantity: numberOf(portion.quantity) ?? numberOf(line.quantity),
          },
        ]
      : [];
  });
const drawPortions = (context: PageContext, portions: Portion[]) =>
  buildLineList(
    portions.map(({ line, quantity }) => buildLine(context, line, quantity))
  );

const trackName = (company: Value, number: Value): TextName => {
  if (company) {
    return number
      ? "customerHub.order.shipment.trackWithCarrierAndNumber_Wd6Yq"
      : "customerHub.order.shipment.trackWithCarrier_Nb3Lx";
  }
  return number
    ? "customerHub.order.shipment.trackWithNumber_Ej8Ts"
    : "customerHub.order.shipment.trackShipment_Ka2Vr";
};
const drawTrackLinks = (hub: Hub, shipment: Fields, order: Fields) => {
  const known = listOf(shipment.trackingInfo)
    .map(fieldsOf)
    .filter(({ url }) => Boolean(url));
  const single = shipment.trackingUrl
    ? [
        {
          company: shipment.trackingCompany,
          number: shipment.trackingNumber,
          url: shipment.trackingUrl,
        },
      ]
    : [];
  const all = known.length > 0 ? known : single;
  return all.length > 0
    ? box(
        "k-stack k-gap-8",
        ...all.map(({ company, number, url }) =>
          linkTo(
            textOf(url),
            [
              hub.say(trackName(company, number), {
                carrier: company,
                trackingNumber: number,
              }),
            ],
            {
              class: "kl-hub-link",
              rel: "noopener noreferrer",
              target: "_blank",
            },
            () => noteOrder(hub, "Customer Hub Clicked Track Shipment", order)
          )
        )
      )
    : undefined;
};

const drawShipment = (
  context: PageContext,
  order: Fields,
  shipment: Fields,
  {
    count,
    portions,
    position,
  }: { count: number; portions: Portion[]; position: number }
) => {
  const { hub } = context;
  const { say } = hub;
  const delivered = hub.formatDate(shipment.deliveredAt, weekday);
  const expected = hub.formatDate(shipment.estimatedDeliveryAt, weekday);
  const notes: Child[] = [
    paragraph(
      "small",
      say(
        statusText(textOf(shipment.status) ?? "", false, order.requiresShipping)
      )
    ),
  ];
  if (delivered || expected) {
    notes.push(
      paragraph(
        "small",
        delivered
          ? say("customerHub.order.shipment.deliveredDate_Ug5Fh", {
              date: delivered,
            })
          : say("customerHub.order.shipment.expectedDate_Ly4Dn", {
              date: expected,
            }),
        { className: "k-secondary" }
      )
    );
  }
  return infoCard(
    say("customerHub.order.shipment.title_Pv7Mc", { count, position }),
    [
      portions.length > 0
        ? drawPortions(context, portions)
        : paragraph(
            "small",
            say("customerHub.order.shipment.itemCount_Sq9Wt", {
              count: numberOf(shipment.totalQuantity) ?? 0,
            })
          ),
    ],
    { foot: drawTrackLinks(hub, shipment, order), notes }
  );
};

/** What is in the order. Orders in several shipments show each of them. */
const drawContents = (context: PageContext, order: Fields): Child[] => {
  const { say } = context.hub;
  const lines = new Map(linesOf(order).map((line) => [idOf(line.id), line]));
  const shipments = listOf(order.fulfillments)
    .map(fieldsOf)
    .toSorted((first, second) =>
      (textOf(first.createdAt) ?? "").localeCompare(
        textOf(second.createdAt) ?? ""
      )
    );
  const waiting = readPortions(order.unfulfilledLineItems, lines);
  const isUnclear = order.isPartiallyFulfilled === true && waiting.length === 0;
  const hasParts = shipments.length > 1 || waiting.length > 0 || isUnclear;
  if (
    order.sourceName === "pos" ||
    order.requiresShipping === false ||
    shipments.length === 0 ||
    !hasParts
  ) {
    const present = presentLines(order);
    return present.length > 0
      ? [
          infoCard(
            say(
              order.requiresShipping === false
                ? "customerHub.order.title.inThisOrder_M3qXt"
                : "customerHub.order.title.inThisDelivery"
            ),
            [buildLineList(present.map((line) => buildLine(context, line)))]
          ),
        ]
      : [];
  }
  const count = Math.max(
    numberOf(order.fulfillmentsCount) ?? 0,
    shipments.length
  );
  return [
    ...shipments.map((shipment, index) =>
      drawShipment(context, order, shipment, {
        count,
        portions: readPortions(
          shipment.fulfillmentLineItems ?? shipment.lineItemIds,
          lines
        ),
        position: index + 1,
      })
    ),
    waiting.length > 0 || isUnclear
      ? infoCard(say("customerHub.order.shipment.notShippedYet_Tc8Nq"), [
          waiting.length > 0
            ? drawPortions(context, waiting)
            : paragraph(
                "small",
                say("customerHub.order.shipment.someItemsNotShipped_Md5Jw")
              ),
        ])
      : undefined,
    order.fulfillmentsTruncated === true
      ? paragraph(
          "tiny",
          say("customerHub.order.shipment.truncated_Xf3Bm", {
            count: shipments.length,
            total: count,
          })
        )
      : undefined,
  ];
};

const drawPrices = (
  { formatMoney, say }: Pick<Hub, "formatMoney" | "say">,
  order: Fields
) => {
  const {
    currency,
    discount,
    duties,
    shipping,
    subtotal,
    tax,
    total,
    totalsBeforeTax,
  } = fieldsOf(order.priceBreakdown);
  const line = (text: string, value: Value, end?: string) =>
    box(
      "k-price-row",
      paragraph("normal", [text, end]),
      paragraph(
        "normal",
        // oxlint-disable-next-line unicorn/prefer-number-coercion -- An empty text is no amount.
        formatMoney(Number.parseFloat(String(value)), currency)
      )
    );
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- An empty text is no amount.
  const reduction = Number.parseFloat(String(discount));
  return infoCard(say("customerHub.order.title.orderSummary"), [
    line(say("customerHub.order.pricing.subtotal"), subtotal),
    line(say("customerHub.order.pricing.shipping"), shipping),
    line(say("customerHub.order.pricing.totalPreTax"), totalsBeforeTax),
    line(say("customerHub.order.pricing.taxes"), tax),
    reduction === 0
      ? undefined
      : line(say("customerHub.order.pricing.discount"), -reduction),
    duties === null || duties === undefined
      ? undefined
      : line(say("customerHub.order.pricing.duties"), duties),
    line(say("customerHub.order.pricing.total"), total, ":"),
  ]);
};

const drawCards = (context: PageContext, order: Fields) => {
  const { hub } = context;
  const { say, session } = hub;
  const isPersonal =
    session.standing !== "recognized" && order.sourceName !== "pos";
  const paid = isFields(order.paymentInfo) ? order.paymentInfo : undefined;
  return box(
    "kl-hub-order-summary__cards k-stack k-gap-16",
    ...drawContents(context, order),
    drawPrices(hub, order),
    isPersonal && order.requiresShipping !== false
      ? infoCard(
          say("customerHub.order.title.shippingInfo"),
          listOf(order.shippingAddress).map((line) =>
            paragraph("normal", textOf(line) ?? "")
          )
        )
      : undefined,
    isPersonal && paid
      ? infoCard(say("customerHub.order.title.payment"), [
          paidWith(
            say("customerHub.card.companyAndLastFourDigits", {
              company: paid.creditCardCompany,
              digits: lastDigits(textOf(paid.creditCardNumber) ?? ""),
            })
          ),
        ])
      : undefined
  );
};

const drawDates = (
  hub: Hub,
  order: Fields,
  estimate: Value,
  isFinished: boolean
) => {
  const { say } = hub;
  const isInStore = order.sourceName === "pos";
  const date = hub.formatDate(estimate, weekday);
  const made = { date: hub.formatDate(order.createdAt, day) };
  return [
    date &&
      (isFinished ? date : say("customerHub.order.expectedDate", { date })),
    isInStore
      ? say("customerHub.order.inStorePurchaseDate", made)
      : say("customerHub.order.orderedDate", made),
    say("customerHub.order.name", { orderName: order.orderName }),
  ]
    .filter(Boolean)
    .map((text) => paragraph("small", text));
};

const drawOrder = (
  context: PageContext,
  order: Fields,
  signal: AbortSignal
) => {
  const { hub } = context;
  const { say } = hub;
  const { estimate, hidesSteps, isFinished, link, status, step, usesApp } =
    readTracking(hub, order);
  const isInStore = order.sourceName === "pos";
  const lines = presentLines(order).filter(canReturn);
  const again = button(say("customerHub.order.button.buyAgain"), {
    isFull: true,
    onClick: () => {
      void holding(again, signal, () => buyAgain(hub, lines));
    },
  });
  return [
    box(
      "kl-hub-order-summary__top k-center",
      heading(
        2,
        say(statusText(status, isInStore && !usesApp, order.requiresShipping))
      ),
      box("k-after", ...drawDates(hub, order, estimate, isFinished)),
      isInStore || hidesSteps
        ? undefined
        : box("k-after k-steps-row", drawSteps(hub, step, order)),
      isInStore
        ? undefined
        : box(
            "k-after",
            paragraph("tiny", say("customerHub.order.title.mostRecentUpdate")),
            paragraph("tiny", hub.formatDate(order.updatedAt, day))
          ),
      box(
        "k-stack k-gap-12",
        lines.length > 0 ? again : undefined,
        returnTarget(
          hub,
          signal,
          usesApp ? step : (textOf(order.status) ?? ""),
          order,
          () => {
            // The page takes no steps here.
          }
        ),
        buildShopifyReturn(hub, order),
        link && !isInStore
          ? outside(say("customerHub.order.button.trackShipment"), link, () =>
              noteOrder(hub, "Customer Hub Clicked Track Shipment", order)
            )
          : undefined,
        buildHelp(hub, signal, order)
      )
    ),
    drawCards(context, order),
  ];
};

/** One order, with what can be done about it. */
export const buildOrder = (context: PageContext) => {
  const {
    data,
    hub,
    live,
    parts: [id = ""],
  } = context;
  const { client, store } = hub;
  const query = store.keyed(`order ${id}`, () =>
    client.askAsMember(`orders/${encodeURIComponent(id)}`)
  );
  const app = store.get("tracking");
  const status = trackingOf(hub, id);
  return box(
    "k-pad-page kl-hub-order-summary",
    live([query, app, status], (signal) => {
      const order = isFields(query.data) ? query.data : fieldsOf(data.order);
      return !order.id ||
        app.status === "loading" ||
        (fieldsOf(app.data).enabled === true && !status.data)
        ? [cover()]
        : drawOrder(context, order, signal).filter(isPresent);
    })
  );
};
