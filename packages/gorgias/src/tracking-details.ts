import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { button } from "./controls.js";
import { shortDate } from "./orders.js";

const statusTexts = new Map([
  ["attempted_delivery", "checkpointAttemptFail"],
  ["confirmed", "confirmed"],
  ["delayed", "checkpointDelayed"],
  ["delivered", "checkpointDelivered"],
  ["failure", "failure"],
  ["in_transit", "checkpointInTransit"],
  ["label_printed", "confirmed"],
  ["label_purchased", "confirmed"],
  ["order_placed", "checkpointOrderPlaced"],
  ["out_for_delivery", "checkpointOutForDelivery"],
  ["picked_up", "checkpointPickedUp"],
  ["ready_for_pickup", "checkpointAvailableForPickup"],
]);
/** What normally happens next. */
const following = new Map([
  ["attempted_delivery", "delivered"],
  ["confirmed", "in_transit"],
  ["in_transit", "out_for_delivery"],
  ["order_placed", "confirmed"],
  ["out_for_delivery", "delivered"],
  ["ready_for_pickup", "delivered"],
]);

const hour = 3_600_000;
const day = 24 * hour;
/** Each unit starts a little before its first full length, as people round. */
const units = [
  ["year", 320 * day, 365 * day],
  ["month", 26 * day, 30 * day],
  ["day", 22 * hour, day],
  ["hour", 0.75 * hour, hour],
  ["minute", 0, 60_000],
] as const;
const relativeTime = (language: string, time: number) => {
  const format = new Intl.RelativeTimeFormat(language.replace("cz", "cs"));
  const elapsed = Math.max(0, Date.now() - time);
  const [unit, , length] =
    units.find(([, start]) => elapsed >= start) ?? units[4];
  return format.format(-Math.max(1, Math.round(elapsed / length)), unit);
};

/** What the carrier or the store wrote, as plain words. */
const messageOf = (message: Value) =>
  textOf(message) ?? textOf(fieldsOf(message).text);

const copyLabel = "Copy the content to clipboard";
const copiedTime = 3000;
const createTrackingLink = (
  { texts }: App,
  url: string,
  number: string | undefined
) => {
  const name = texts.portal("tracking");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const copy = button(
    "⧉",
    "icon",
    () => {
      clearTimeout(timer);
      void navigator.clipboard.writeText(number ?? "");
      copy.ariaLabel = "Copied to clipboard";
      timer = setTimeout(() => {
        copy.ariaLabel = copyLabel;
      }, copiedTime);
    },
    copyLabel
  );
  copy.ariaLive = "polite";
  // Pages without a secure address cannot write to the clipboard.
  const canCopy = Boolean(number) && "clipboard" in navigator;
  return element(
    "div",
    { class: "link" },
    `${name}: `,
    element(
      "a",
      {
        "aria-label": "Open tracking link in a new tab",
        href: url,
        rel: "noopener noreferrer",
        target: "_blank",
        title: `${name} ${number ?? ""}`,
      },
      number ?? url
    ),
    canCopy ? copy : undefined
  );
};

const describeStep = (
  { texts }: App,
  checkpoint: Fields,
  className: string,
  message?: string
) => {
  const { language } = texts;
  const status = textOf(checkpoint.status) ?? "";
  const time = Date.parse(textOf(checkpoint.happened_at) ?? "");
  const place = [textOf(checkpoint.city), textOf(checkpoint.country_name)]
    .filter(Boolean)
    .join(", ");
  const clock = Number.isNaN(time)
    ? ""
    : new Intl.DateTimeFormat(language.replace("cz", "cs"), {
        hour: "numeric",
        minute: "2-digit",
      }).format(time);
  const when =
    clock && `${shortDate(checkpoint.happened_at, language)} - ${clock}`;
  return element(
    "li",
    { class: className },
    element("strong", {}, texts.named(statusTexts.get(status) ?? status)),
    when && element("small", {}, [when, place].filter(Boolean).join(" | ")),
    message && element("p", {}, message)
  );
};

const deliveryTexts = new Map([
  ["delivered", "deliveredOn"],
  ["ready_for_pickup", "checkpointAvailableForPickup"],
] as const);
const deliveryText = (status: string) =>
  status === "delivered" || status === "ready_for_pickup"
    ? (deliveryTexts.get(status) ?? "estimatedDelivery")
    : "estimatedDelivery";
const troubled = new Set(["attempted_delivery", "failure"]);
const toneOf = (status: string) => {
  if (status === "delivered") {
    return "good";
  }
  return troubled.has(status) ? "bad" : "";
};

const describeSteps = (
  app: App,
  order: Fields,
  fulfillment: Fields,
  tracking: Fields
) => {
  const { texts } = app;
  const updated = Date.parse(textOf(tracking.last_updated_at) ?? "");
  // Carriers add their latest checkpoint at the end.
  const checkpoint =
    listOf(tracking.checkpoints).map(fieldsOf).at(-1) ??
    ({
      happened_at: order.created_at,
      message:
        fulfillment.gorgias_order_status === "unfulfilled"
          ? fieldsOf(fulfillment.flows).track_order_unfulfilled_message
          : undefined,
      status: "order_placed",
    } satisfies Fields);
  const next = following.get(textOf(checkpoint.status) ?? "");
  return [
    !Number.isNaN(updated) &&
      element(
        "div",
        { class: "hint" },
        `${texts.portal("lastUpdated")} ${relativeTime(texts.language, updated)}`
      ),
    element(
      "ol",
      { class: `steps ${toneOf(textOf(tracking.status) ?? "")}` },
      describeStep(app, checkpoint, "now", messageOf(checkpoint.message)),
      next && describeStep(app, { status: next }, "next")
    ),
  ];
};

/** Draw where a shipment is, from the carrier's details or the order alone. */
export const describeTracking = (
  app: App,
  order: Fields,
  fulfillment: Fields,
  tracking?: Fields
): Node[] => {
  const { texts } = app;
  const expected = Date.parse(textOf(tracking?.expected_delivery) ?? "");
  const company =
    textOf(tracking?.tracking_company) || textOf(fulfillment.tracking_company);
  const numbers = listOf(
    tracking?.tracking_numbers ?? fulfillment.tracking_numbers
  ).map(textOf);
  const urls = listOf(
    tracking?.courier_tracking_urls ?? fulfillment.tracking_urls
  )
    .map(textOf)
    .filter(isPresent);
  const parts = [
    !Number.isNaN(expected) &&
      element(
        "div",
        {},
        element(
          "div",
          { class: "caption" },
          texts.portal(deliveryText(textOf(tracking?.status) ?? ""))
        ),
        element(
          "div",
          { class: "date" },
          new Intl.DateTimeFormat(texts.language.replace("cz", "cs"), {
            day: "numeric",
            month: "long",
            weekday: "long",
          }).format(expected)
        )
      ),
    company &&
      element(
        "strong",
        {},
        texts.portal("trackOrderSentVia", { trackingCompany: company })
      ),
    ...urls.map((url, index) =>
      createTrackingLink(app, url, numbers[index] || numbers.at(-1))
    ),
    ...(tracking ? describeSteps(app, order, fulfillment, tracking) : []),
  ];
  return parts.filter((part) => part instanceof Node);
};
