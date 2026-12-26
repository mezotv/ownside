import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App, OpenView } from "./app.js";
import { paths } from "./app.js";
import { money } from "./content.js";
import { button } from "./controls.js";
import { createId } from "./identifiers.js";
import {
  addressOf,
  itemsOf,
  priceOf,
  reduceFulfillment,
  reduceOrder,
  shortDate,
  showPrice,
} from "./orders.js";
import { describeTracking } from "./tracking-details.js";

const firstPage = 3;
const nextPage = 6;

const statusTexts = new Map([
  ["attempted_delivery", "attemptedDelivery"],
  ["awaiting_fulfillment", "awaitingFulfillment"],
  ["awaiting_payment", "awaitingPayment"],
  ["cancelled", "cancelled"],
  ["confirmed", "confirmed"],
  ["delivered", "delivered"],
  ["failure", "failedDelivery"],
  ["in_transit", "inTransit"],
  ["label_printed", "labelPrinted"],
  ["label_purchased", "labelPurchased"],
  ["on_hold", "onHold"],
  ["out_for_delivery", "outForDelivery"],
  ["partially_fulfilled", "partiallyFulfilled"],
  ["partially_refunded", "partiallyRefunded"],
  ["processing_fulfillment", "processingFulfillment"],
  ["ready_for_pickup", "readyForPickup"],
  ["refunded", "refunded"],
  ["scheduled", "scheduled"],
  ["unfulfilled", "unfulfilled"],
]);

/** Colors of the badge beside a shipment. Others are grey. */
const tones = new Map([
  ["attempted_delivery", "warning"],
  ["cancelled", "bad"],
  ["delivered", "good"],
  ["failed_delivery", "bad"],
  ["failed_fulfillment", "bad"],
  ["in_transit", "info"],
  ["out_for_delivery", "info"],
  ["pending_delivery", "info"],
  ["processing_fulfillment", "info"],
  ["ready_for_pickup", "info"],
  ["unfulfilled", "info"],
]);

/** The number of the items, without those that came back. */
const describeQuantity = (item: Fields) => {
  const quantity = numberOf(item.quantity) ?? 0;
  const returned = numberOf(item.refunded_quantity) ?? 0;
  return element(
    "div",
    {},
    element("strong", {}, "Qty"),
    " ",
    returned > 0 ? element("s", {}, String(quantity)) : undefined,
    returned > 0 ? " " : undefined,
    String(quantity - returned),
    returned > 0
      ? element("div", {}, `${returned} items were returned.`)
      : undefined
  );
};

const describeItem = (app: App, item: Fields) => {
  const { amount, currency } = priceOf(item);
  const price = money(amount, currency, app.texts.language) ?? "";
  const picture = textOf(item.product_image_url);
  return element(
    "li",
    { class: "item" },
    picture
      ? element("img", { alt: "", loading: "lazy", src: picture })
      : element("span", { "aria-hidden": "true", class: "blank" }),
    element(
      "div",
      { class: "fill" },
      element(
        "strong",
        { "data-product": numberOf(item.product_id) },
        textOf(item.title) ?? textOf(item.name)
      ),
      textOf(item.variant_title) &&
        element("div", {}, textOf(item.variant_title)),
      describeQuantity(item),
      price &&
        element(
          "div",
          {},
          element("strong", {}, app.texts.portal("price")),
          ` ${price}`
        )
    )
  );
};

/** What the visitor can do with one shipment. The service decides for each. */
const describeActions = (
  app: App,
  order: Fields,
  fulfillment: Fields,
  onTrack: (() => void) | undefined
) => {
  const { texts } = app;
  const { portal } = app.account;
  const flows = fieldsOf(fulfillment.flows);
  const state = { fulfillment, order };
  const offered = [
    ["track", portal.track && flows.track_order === true && onTrack, onTrack],
    [
      "return",
      portal.returns && flows.return_order === true,
      () => app.go(paths.returns, state),
    ],
    [
      "cancel",
      portal.cancel && flows.cancel_order === true,
      () => app.go(paths.cancel, state),
    ],
    [
      "reportIssue",
      portal.report && listOf(flows.report_issue_reasons).length > 0,
      () => app.go(paths.report, state),
    ],
  ] as const;
  return element(
    "div",
    { class: "choices" },
    ...offered.flatMap(([key, isOffered, run]) =>
      isOffered && run
        ? [
            button(
              texts.portal(key),
              "entry",
              run,
              `${texts.portal(key)} ${texts.portal("order")} ${textOf(order.name) ?? ""}`
            ),
          ]
        : []
    )
  );
};

const line = (name: string, value: string, className = "line") =>
  element(
    "div",
    { class: className },
    element("span", {}, name),
    element("span", {}, value)
  );

const describeAddress = (title: string, order: Fields, key: string) => {
  const { country, name } = fieldsOf(order[key]);
  const lines = [textOf(name), addressOf(order, key), textOf(country)].filter(
    isPresent
  );
  return lines.some(Boolean)
    ? element(
        "section",
        {},
        element("h3", {}, title),
        ...lines.map((text) => element("div", {}, text))
      )
    : undefined;
};

const totalOf = (order: Fields, language: string) => {
  const { amount, currency_code: currency } = fieldsOf(
    fieldsOf(order.total_price_set).presentment_money
  );
  const total = Number(amount) - (numberOf(order.refunded_amount) ?? 0);
  return Number.isNaN(total) ? "" : (money(total, currency, language) ?? "");
};

const paying = new Set(["authorization", "capture", "sale"]);
/** The last digits of the card that paid an order. */
const cardOf = (payments: readonly Fields[]) => {
  const latest = payments
    .filter(({ kind }) => paying.has(textOf(kind) ?? ""))
    .toSorted(
      (one, other) =>
        Date.parse(textOf(other.created_at) ?? "") -
        Date.parse(textOf(one.created_at) ?? "")
    )
    .map(({ payment_details: found }) => fieldsOf(found))
    .find(
      ({ credit_card_company: company, credit_card_number: number }) =>
        company && number
    );
  return (textOf(latest?.credit_card_number) ?? "").slice(-9).trim();
};

const describeTotals = (app: App, order: Fields, payments: Fields[]) => {
  const { texts } = app;
  const { language } = texts;
  const { currency_code: currency } = fieldsOf(
    fieldsOf(order.total_price_set).presentment_money
  );
  const card = cardOf(payments);
  return [
    describeAddress(
      texts.portal("shippingInformation"),
      order,
      "shipping_address"
    ),
    describeAddress(
      texts.portal("billingInformation"),
      order,
      "billing_address"
    ),
    element(
      "div",
      { class: "totals" },
      card && line(texts.portal("payment"), card),
      line(
        texts.portal("subtotal"),
        showPrice(order.subtotal_price_set, language)
      ),
      line(
        texts.portal("refunded"),
        money(numberOf(order.refunded_amount) ?? 0, currency, language) ?? ""
      ),
      line(
        texts.portal("shipping"),
        showPrice(order.total_shipping_price_set, language)
      )
    ),
    line(texts.portal("total"), totalOf(order, language), "line title"),
  ];
};

const shipmentsOf = (order: Fields) => listOf(order.fulfillments).map(fieldsOf);

/** A press on a card, unless it was meant for a control inside. */
const isOnCard = ({ target }: Event) =>
  !(target instanceof Element && target.closest("a,button"));

/** The orders of the signed-in customer, and one of them in detail. */
export const openOrdersView: OpenView = (app, _state, signal) => {
  const { chat, portal, texts } = app;
  let orders: readonly Fields[] = [];
  let shown = firstPage;
  let open: Fields | undefined;
  let isEmptied = false;
  const payments = new Map<Fields, Fields[]>();
  const pages = new Map<number, string>();
  const asked = new Set<number>();

  /** Names of products lead to their pages once the store named them. */
  const drawLinks = () => {
    const names =
      chat.messages.element.parentElement?.querySelectorAll<HTMLElement>(
        ".sheet [data-product]"
      ) ?? [];
    for (const name of names) {
      const url = pages.get(Number(name.dataset.product));
      const title = name.textContent;
      if (url && !name.querySelector("a")) {
        name.replaceChildren(
          element(
            "a",
            {
              "aria-label": `View product ${title}`,
              href: url,
              rel: "noopener noreferrer",
              target: "_blank",
            },
            title
          )
        );
      }
    }
  };
  const findPages = async (list: readonly Fields[]) => {
    const ids = list
      .flatMap(({ fulfillments }) => listOf(fulfillments).map(fieldsOf))
      .flatMap(itemsOf)
      .map(({ product_id: id }) => numberOf(id))
      .filter(isPresent)
      .filter((id) => !asked.has(id));
    const wanted = [...new Set(ids)];
    for (const id of wanted) {
      asked.add(id);
    }
    for (const [id, url] of await app.products.pagesOf(wanted)) {
      pages.set(id, url);
    }
    if (!signal.aborted) {
      drawLinks();
    }
  };
  const show = (...content: Node[]) => {
    chat.showSheet(...content);
    drawLinks();
  };

  const track = async (order: Fields, fulfillment: Fields, place: Element) => {
    place.replaceChildren(...describeTracking(app, order, fulfillment));
    app.session.send("track-order", {
      capturedMail: app.email,
      fulfillment: reduceFulfillment(fulfillment),
      metadata: { previewMode: false },
      order: reduceOrder(order),
    });
    portal.count("track_order", createId(), {
      shopifyOrderId: String(order.id),
    });
    const found = await portal.track(order, fulfillment);
    if (found && !signal.aborted) {
      place.replaceChildren(
        ...describeTracking(app, order, fulfillment, found)
      );
    }
  };
  const describeStatus = (order: Fields, fulfillment: Fields) => {
    const status =
      textOf(fulfillment.gorgias_order_status) ??
      textOf(fulfillment.shipment_status) ??
      textOf(order.fulfillment_status) ??
      "";
    if (
      !status ||
      status.endsWith("status_unavailable") ||
      itemsOf(fulfillment).length === 0
    ) {
      return;
    }
    const badge = element(
      "span",
      { class: "badge-text", "data-tone": tones.get(status) },
      texts.named(statusTexts.get(status) ?? status)
    );
    if (status === "in_transit") {
      badge.title = `${texts.portal("lastUpdated")} ${shortDate(fulfillment.updated_at, texts.language)} - ${texts.portal("shipmentBeingDelivered")}`;
    }
    return badge;
  };
  const describeShipment = (
    order: Fields,
    fulfillment: Fields,
    index: number,
    onTrack?: () => void
  ) => {
    const place = element("div", { "aria-live": "polite", class: "tracking" });
    const isTracked =
      !onTrack &&
      app.account.portal.track &&
      fieldsOf(fulfillment.flows).track_order === true;
    if (isTracked) {
      void track(order, fulfillment, place);
    }
    return element(
      "section",
      {},
      element(
        "div",
        { class: "line" },
        element("strong", {}, `${texts.portal("shipment")} #${index + 1}`),
        describeStatus(order, fulfillment)
      ),
      isTracked ? place : undefined,
      element(
        "ul",
        { class: "items" },
        ...itemsOf(fulfillment).map((item) => describeItem(app, item))
      ),
      describeActions(app, order, fulfillment, onTrack)
    );
  };
  const nameOf = (order: Fields) =>
    `${texts.portal("order")} ${textOf(order.name) ?? "N/A"}`;
  const drawDetails = (order: Fields) => {
    open = order;
    const rest = element("div", { class: "rest" });
    const drawRest = () =>
      rest.replaceChildren(
        ...describeTotals(app, order, payments.get(order) ?? []).filter(
          isPresent
        )
      );
    drawRest();
    show(
      element(
        "article",
        { class: "order" },
        line(nameOf(order), totalOf(order, texts.language), "line title"),
        element(
          "div",
          { class: "hint" },
          `Order placed on ${shortDate(order.created_at, texts.language)}`
        ),
        ...shipmentsOf(order).map((fulfillment, index) =>
          describeShipment(order, fulfillment, index)
        ),
        rest
      )
    );
    app.refresh();
    return drawRest;
  };
  let drawRest: (() => void) | undefined;
  const openOrder = (order: Fields) => {
    drawRest = drawDetails(order);
  };
  const loadPayments = async (order: Fields) => {
    if (payments.has(order)) {
      return;
    }
    payments.set(order, []);
    payments.set(order, await portal.payments(order));
    if (open === order && !signal.aborted) {
      drawRest?.();
    }
  };
  const describeOrder = (order: Fields) => {
    void loadPayments(order);
    const card = element(
      "article",
      { class: "order pressable" },
      element(
        "div",
        { class: "line title" },
        button(nameOf(order), "name", () => openOrder(order)),
        element("span", {}, totalOf(order, texts.language))
      ),
      ...shipmentsOf(order).map((fulfillment, index) =>
        describeShipment(order, fulfillment, index, () => openOrder(order))
      )
    );
    card.addEventListener("click", (event) => {
      if (isOnCard(event)) {
        openOrder(order);
      }
    });
    return card;
  };
  const drawList = () => {
    open = undefined;
    const rest = orders.length - shown;
    const next = Math.min(rest, nextPage);
    const cards = orders.slice(0, shown).map(describeOrder);
    const more = button(
      next === 1
        ? texts.portal("see1MoreOrder")
        : texts.portal("seeMoreOrders", { nextPageOrderCount: next }),
      "plain",
      () => {
        const first = shown;
        shown += nextPage;
        const added = drawList()[first];
        added?.scrollIntoView({ behavior: "smooth", block: "center" });
        added
          ?.querySelector<HTMLElement>(".name")
          ?.focus({ preventScroll: true });
      }
    );
    show(...cards, ...(rest > 0 ? [more] : []));
    void findPages(orders.slice(0, shown));
    app.refresh();
    return cards;
  };
  const drawProblem = (text: string, retry?: () => void) =>
    chat.showSheet(
      element("p", { role: "alert" }, text),
      ...(retry ? [button(texts.portal("retry"), "secondary", retry)] : [])
    );
  const load = async () => {
    chat.showSheet(element("p", { role: "status" }, "…"));
    const answer = await portal.orders();
    if (signal.aborted) {
      return;
    }
    if (answer.expired) {
      portal.signOut();
      app.home();
      void app.openOrders();
      return;
    }
    if (answer.error) {
      drawProblem(texts.portal("errorFetchingOrders"), () => {
        void load();
      });
      return;
    }
    ({ orders } = answer);
    if (orders.length > 0) {
      drawList();
    } else {
      drawProblem(
        texts.portal(
          portal.customerEmail
            ? "customerHasNoOrdersEmail"
            : "customerHasNoOrdersPhone"
        )
      );
      app.refresh();
    }
  };
  void load();
  return {
    get look() {
      return open ? "conversation" : undefined;
    },
    onBack() {
      if (!open) {
        return false;
      }
      drawList();
      return true;
    },
    refresh() {
      // After a sign-out the page stays open without the orders.
      if (orders.length > 0 && !portal.signedIn && !isEmptied) {
        isEmptied = true;
        orders = [];
        open = undefined;
        chat.showSheet();
        app.refresh();
      }
    },
    title: texts.portal("yourOrders"),
  };
};
