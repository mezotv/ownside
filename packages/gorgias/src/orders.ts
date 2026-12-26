import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import { paths } from "./app.js";
import { escapeHtml, money } from "./content.js";
import { promisesReply } from "./replies.js";
import type { PortalText } from "./texts.js";

export type OrderFlow = "CANCEL" | "REPORT_ISSUE" | "RETURN";
const rule = "-".repeat(39);

const pick = (source: Fields, names: readonly string[]): Fields =>
  Object.fromEntries(names.map((name) => [name, source[name]]));
const reduceItems = (source: Fields) =>
  listOf(source.line_items)
    .map(fieldsOf)
    .map((item) =>
      pick(item, [
        "id",
        "title",
        "name",
        "quantity",
        "product_id",
        "product_image_url",
        "variant_title",
      ])
    );
/** The parts of an order that agents need. */
export const reduceOrder = (order: Fields): Fields => ({
  ...pick(order, [
    "id",
    "financial_status",
    "order_number",
    "name",
    "fulfillment_status",
  ]),
  line_items: reduceItems(order),
});
export const reduceFulfillment = (fulfillment: Fields): Fields => ({
  ...pick(fulfillment, [
    "id",
    "name",
    "shipment_status",
    "tracking_company",
    "gorgias_order_status",
  ]),
  line_items: reduceItems(fulfillment),
});

export const itemsOf = (source: Fields) =>
  listOf(source.line_items).map(fieldsOf);
export const priceOf = (item: Fields) => {
  const { presentment_money: shown } = fieldsOf(item.price_set);
  const price = fieldsOf(shown);
  return {
    amount: Number(textOf(price.amount) ?? textOf(item.price) ?? 0),
    currency: textOf(price.currency_code) ?? "",
  };
};
/** Show a price of an order, which carries its amount in the visitor's currency. */
export const showPrice = (set: Value, language: string) => {
  const { amount, currency_code: currency } = fieldsOf(
    fieldsOf(set).presentment_money
  );
  return money(amount, currency, language) ?? "";
};
export const addressOf = (order: Fields, name = "shipping_address") => {
  const address = fieldsOf(order[name]);
  return ["address1", "address2", "city", "province_code", "zip"]
    .map((part) => textOf(address[part]))
    .filter(Boolean)
    .join(", ");
};
/** A date as numbers, such as 05/01/2026. */
export const shortDate = (value: Value, language: string) => {
  const time = Date.parse(textOf(value) ?? "");
  return Number.isNaN(time)
    ? ""
    : new Intl.DateTimeFormat(language.replace("cz", "cs"), {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(time);
};
export const dateOf = (value: Value) => {
  const time = Date.parse(textOf(value) ?? "");
  return Number.isNaN(time) ? "" : new Date(time).toLocaleString();
};

const strong = (text: string) =>
  `<span style="font-weight: 500;">${escapeHtml(text)}</span>`;

/** The request as the visitor sees it, and as agents receive it. */
const describe = (
  app: App,
  title: string,
  lines: readonly (readonly [PortalText, string])[]
) => {
  const named = lines.map(
    ([key, value]) => [app.texts.portal(key), value || "/"] as const
  );
  const rows = [
    strong(title),
    rule,
    ...named.map(([label, value]) => `${escapeHtml(label)}: ${strong(value)}`),
  ];
  return {
    html: `<div>${rows.map((row) => `<div>${row}</div>`).join("")}</div>`,
    text: [
      title,
      rule,
      ...named.map(([label, value]) => `${label}: ${value}`),
    ].join("\n"),
  };
};

export interface OrderRequest {
  /** What the account answers without an agent. */
  automated?: Fields | undefined;
  flow: OrderFlow;
  fulfillment: Fields;
  order: Fields;
  reason?: Fields;
  /** Items of a return, with the chosen quantities. */
  items?: Fields[];
}

const linesFor = (request: OrderRequest, language: string) => {
  const { flow, fulfillment, items = [], order } = request;
  const [trackingUrl] = listOf(fulfillment.tracking_urls).map(textOf);
  const [trackingNumber] = listOf(fulfillment.tracking_numbers).map(textOf);
  const names = itemsOf(fulfillment)
    .map(({ name, title }) => textOf(name) ?? textOf(title))
    .filter(isPresent)
    .join(", ");
  const name = textOf(order.name) ?? "";
  const placed = dateOf(order.created_at);
  const shipment = textOf(fulfillment.name) ?? "";
  const address = ["shippingAddress", addressOf(order)] as const;
  if (flow === "REPORT_ISSUE") {
    return [
      ["order", name],
      ["fulfillment", shipment],
      ["itemNames", names],
      ["trackingNumber", trackingNumber ?? ""],
      ["orderPlaced", placed],
      address,
    ] as const;
  }
  if (flow === "CANCEL") {
    return [
      ["orderNumber", name],
      ["fulfillment", shipment],
      ["itemNames", names],
      ["trackingUrl", trackingUrl ?? ""],
      ["orderCreated", placed],
      address,
    ] as const;
  }
  const total = items.reduce(
    (sum, item) => sum + priceOf(item).amount * (numberOf(item.quantity) ?? 0),
    0
  );
  const currency = items[0] ? priceOf(items[0]).currency : "";
  return [
    ["orderNumber", name],
    [
      "itemsRequestedForReturn",
      items
        .map((item) => `${item.quantity}x ${item.name ?? item.title}`)
        .join(", "),
    ],
    ["total", money(total, currency, language) ?? ""],
    ["orderCreated", placed],
    address,
  ] as const;
};

/** What the visitor asks for, as a message with everything agents need. */
export const describeRequest = (app: App, request: OrderRequest) => {
  const { automated, flow, fulfillment, order, reason } = request;
  const { account, features, identity, texts } = app;
  const reasonKey = textOf(reason?.reasonKey);
  const title =
    flow === "REPORT_ISSUE"
      ? texts.named(reasonKey ?? "")
      : texts.portal(
          flow === "CANCEL"
            ? "cancelMessageDescription"
            : "iWouldLikeToReturnTheFollowingItems"
        );
  const flowFields = (detailed: boolean): Fields => ({
    flow,
    ...(reasonKey && { issueReasonKey: reasonKey }),
    ...(automated && { automatedResponse: automated }),
    fulfillment: detailed ? fulfillment : reduceFulfillment(fulfillment),
    order: detailed ? order : reduceOrder(order),
    shopName: account.shopName,
    shopType: account.shopType,
  });
  const metadata: Fields = {
    capturedMail: app.email,
    chatAvailability: app.availability.state,
    revenueId: identity.revenueId(),
    selfServiceFlow: flowFields(false),
    ...(features.assistant() && {
      isAiAgentConversation: true,
      isExpectingAiAgentResponse: true,
    }),
  };
  return {
    content: {
      ...describe(app, title, linesFor(request, texts.language)),
      metadata,
    },
    flowFields,
    title,
  };
};

/** Send a request to the agents, or keep it for later when nobody can answer. */
export const sendRequest = (app: App, request: OrderRequest) => {
  const { flow, fulfillment } = request;
  const { content, title } = describeRequest(app, request);
  const { metadata } = content;
  if (!app.availability.online && !app.features.assistant()) {
    app.go(paths.offline, {
      automatedResponse: fieldsOf(request.automated),
      flow,
      messages: [{ content, fromAgent: false }],
      origin: { reportIssueReasonKey: request.reason?.reasonKey },
      selfServiceFlow: metadata.selfServiceFlow,
      subject: { type: "other", value: title },
    });
    return;
  }
  const first: Fields = {
    ...content,
    fulfillment: {
      ...fulfillment,
      ...(request.items && { line_items: request.items }),
    },
  };
  if (promisesReply(app)) {
    app.go(paths.chat, { first, request: metadata });
    return;
  }
  app.conversation.notePending();
  app.handOver("pending-live-chat-init", {
    botName: app.account.name,
    messageHistory: [{ content: first, fromAgent: false }],
    metadata: { ...metadata, currentUrl: window.location.href },
  });
};
