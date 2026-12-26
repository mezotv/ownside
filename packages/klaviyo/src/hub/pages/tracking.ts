import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import type { Hub } from "../context.js";
import type { TextName } from "../english.js";
import { box } from "../parts.js";
import type { Query } from "../queries.js";

type Special = "ORDER_DELAYED" | "RETURNED_TO_SENDER" | "SHIPMENT_ERROR";
interface Provider {
  normal: Record<string, string>;
  special: Record<string, Special>;
}
/** What the states of the tracking apps mean for an order. */
const providers = new Map<string, Provider>(
  Object.entries({
    malomo: {
      normal: {
        SHIPMENT_CREATED: "LABEL_PURCHASED",
        ShipmentDeliveryAttempted: "ATTEMPTED_DELIVERY",
        available_for_pickup: "READY_FOR_PICKUP",
        cancelled: "PLACED",
        delivered: "DELIVERED",
        failure: "ATTEMPTED_DELIVERY",
        in_transit: "IN_TRANSIT",
        out_for_delivery: "OUT_FOR_DELIVERY",
        pre_transit: "PLACED",
      },
      special: {
        FulfillmentStalled: "ORDER_DELAYED",
        ShipmentReturnToSender: "RETURNED_TO_SENDER",
        ShipmentStalled: "ORDER_DELAYED",
        error: "SHIPMENT_ERROR",
        returned_to_sender: "RETURNED_TO_SENDER",
        unknown: "SHIPMENT_ERROR",
      },
    },
    wonderment: {
      normal: {
        ATTEMPTED_DELIVERY: "ATTEMPTED_DELIVERY",
        CANCELLED: "PLACED",
        CARRIER_PICKED_UP: "IN_TRANSIT",
        CONFIRMED: "CONFIRMED_SHIPMENT",
        DELIVERED: "DELIVERED",
        IN_TRANSIT: "IN_TRANSIT",
        OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY",
        PRE_TRANSIT: "PLACED",
        READY_FOR_PICKUP: "READY_FOR_PICKUP",
        SHIPMENT_CREATED: "LABEL_PURCHASED",
      },
      special: {
        NOT_DELIVERED: "SHIPMENT_ERROR",
        RETURNED: "RETURNED_TO_SENDER",
        SHIPMENT_STALLED: "ORDER_DELAYED",
      },
    },
  } satisfies Record<string, Provider>)
);

const words = new Map<string, TextName>([
  ["ATTEMPTED_DELIVERY", "customerHub.order.status.attemptedDelivery"],
  ["CANCELED", "customerHub.order.status.cancelled"],
  ["CARRIER_PICKED_UP", "customerHub.order.status.carrierPickedUp"],
  ["CONFIRMED", "customerHub.order.status.confirmed"],
  ["CONFIRMED_SHIPMENT", "customerHub.order.status.shipped"],
  ["DELAYED", "customerHub.order.status.orderDelayed"],
  ["DELIVERED", "customerHub.order.status.delivered"],
  ["FAILURE", "customerHub.order.status.failure"],
  ["FULFILLED", "customerHub.order.status.shipped"],
  ["IN_TRANSIT", "customerHub.order.status.inTransit"],
  ["LABEL_PRINTED", "customerHub.order.status.labelCreated"],
  ["LABEL_PURCHASED", "customerHub.order.status.labelCreated"],
  ["LABEL_VOIDED", "customerHub.order.status.labelVoided_Zt5Bp"],
  ["MARKED_AS_FULFILLED", "customerHub.order.status.shipped"],
  ["NOT_DELIVERED", "customerHub.order.status.notDelivered"],
  ["ORDER_DELAYED", "customerHub.order.status.orderDelayed"],
  ["OUT_FOR_DELIVERY", "customerHub.order.status.outForDelivery"],
  ["PARTIALLY_SHIPPED", "customerHub.order.status.partiallyShipped_Hn7Kd"],
  ["PICKED_UP", "customerHub.order.status.pickedUp_Qm4Wv"],
  ["PREPARING_FOR_SHIPMENT", "customerHub.order.status.preparingForShipment"],
  ["READY_FOR_PICKUP", "customerHub.order.status.readyForPickup"],
  ["REFUNDED", "customerHub.order.status.refunded"],
  ["RETURNED_TO_SENDER", "customerHub.order.status.returnedToSender"],
  ["SHIPMENT_ERROR", "customerHub.order.status.shipmentError"],
  ["SUBMITTED", "customerHub.order.status.submitted_Rc9Xf"],
]);
export const statusText = (
  status: string,
  isInStore: boolean,
  requiresShipping: Value = true
): TextName => {
  if (isInStore) {
    return "customerHub.order.status.pos";
  }
  return status === "FULFILLED" && requiresShipping === false
    ? "customerHub.order.status.complete_K7pXz"
    : (words.get(status) ?? "customerHub.order.status.placed");
};

const stepGroups = [
  [],
  [
    "CONFIRMED",
    "LABEL_PRINTED",
    "LABEL_PURCHASED",
    "LABEL_VOIDED",
    "PLACED",
    "PREPARING_FOR_SHIPMENT",
    "SUBMITTED",
  ],
  [
    "CARRIER_PICKED_UP",
    "CONFIRMED_SHIPMENT",
    "DELAYED",
    "FULFILLED",
    "IN_TRANSIT",
    "MARKED_AS_FULFILLED",
    "PARTIALLY_SHIPPED",
  ],
  ["ATTEMPTED_DELIVERY", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP"],
  ["DELIVERED", "PICKED_UP", "REFUNDED", "RETURNED_TO_SENDER"],
];
const wooStepGroups = [
  ["CANCELED"],
  ["CONFIRMED", "PLACED"],
  [],
  ["CONFIRMED_SHIPMENT", "PREPARING_FOR_SHIPMENT"],
  ["DELAYED", "FULFILLED", "IN_TRANSIT", "MARKED_AS_FULFILLED"],
];
const steps = 4;
const wooUsual = 2;
const stepsOf = (hub: Hub, status: string, order: Fields) => {
  if (
    order.sourceName === "pos" ||
    (status === "FULFILLED" && order.requiresShipping === false)
  ) {
    return steps;
  }
  const isWoo = hub.settings.store === "woocommerce";
  const step = (isWoo ? wooStepGroups : stepGroups).findIndex((group) =>
    group.includes(status)
  );
  if (step !== -1) {
    return step;
  }
  return isWoo ? wooUsual : 0;
};

/** How far an order came, in four steps. */
export const drawSteps = (hub: Hub, status: string, order: Fields) => {
  const done = stepsOf(hub, status, order);
  return box(
    "k-steps",
    ...Array.from({ length: steps }, (_, index) =>
      box(index < done ? "k-done" : "")
    )
  );
};

export const isBad = (status: string) =>
  ["CANCELED", "DELAYED", "FAILURE", "NOT_DELIVERED", "ORDER_DELAYED"].includes(
    status
  );
const isDone = (status: string, order: Fields) =>
  ["CANCELED", "DELIVERED", "PICKED_UP", "REFUNDED"].includes(status) ||
  (status === "FULFILLED" && order.requiresShipping === false) ||
  order.sourceName === "pos";

export const isPresentLine = ({ currentQuantity }: Fields) => {
  const quantity = numberOf(currentQuantity);
  return quantity === undefined || quantity > 0;
};
export const linesOf = (order: Fields) => listOf(order.lineItems).map(fieldsOf);
export const presentLines = (order: Fields) =>
  linesOf(order).filter(isPresentLine);

/** The status of the shipment, from the app that tracks it. */
export const trackingOf = (hub: Hub, id: string): Query =>
  hub.store.keyed(`status ${id}`, async () => {
    const { client, session, store } = hub;
    const app = store.get("tracking");
    if (session.standing === "guest") {
      return;
    }
    if (app.status === "loading") {
      await app.refresh();
    }
    return fieldsOf(app.data).enabled === true
      ? client.mine(`orders/${encodeURIComponent(id)}/status`)
      : undefined;
  });

export interface Tracked {
  /** Whether the app that tracks shipments still has to answer. */
  isWaiting: boolean;
  isFinished: boolean;
  estimate: Value;
  hidesSteps: boolean;
  link: string | undefined;
  /** The status that the text names. */
  status: string;
  /** The status that the steps show. */
  step: string;
  usesApp: boolean;
}

/** Where the visitor follows a shipment when no app tells it. */
const plainLink = ({ settings, shop }: Hub, order: Fields) => {
  if (order.sourceName === "pos") {
    return;
  }
  const storeId = idOf(settings.data.storeId);
  return (
    textOf(fieldsOf(order.latestFulfillment).trackingUrl) ||
    (storeId ? shop.orderLink(storeId, idOf(order.id)) : undefined) ||
    undefined
  );
};

/** Join an order with what the app of the merchant knows about its shipment. */
export const readTracking = (hub: Hub, order: Fields): Tracked => {
  const { store } = hub;
  const id = idOf(order.id);
  const app = fieldsOf(store.get("tracking").data);
  const own = textOf(order.status) ?? "";
  const plain = plainLink(hub, order);
  const query = trackingOf(hub, id);
  const reply = fieldsOf(query.data);
  const provider = providers.get(textOf(app.provider) ?? "");
  const isOn = app.enabled === true && hub.session.standing !== "guest";
  const status = textOf(order.shipmentStatus) || own;
  if (
    !isOn ||
    !provider ||
    !query.data ||
    ["CANCELED", "REFUNDED"].includes(own)
  ) {
    return {
      estimate: order.estimatedDeliveryAt,
      hidesSteps: false,
      isFinished: isDone(status, order),
      isWaiting: isOn && !query.data,
      link: plain,
      status,
      step: status,
      usesApp: false,
    };
  }
  const current = textOf(reply.currentStatus) ?? "";
  const step = provider.normal[current] ?? "PLACED";
  const special = provider.special[current];
  const shown = special ?? step;
  return {
    estimate:
      textOf(reply.estimatedDelivery)?.trim() || order.estimatedDeliveryAt,
    hidesSteps: special !== undefined,
    isFinished: isDone(shown, order),
    isWaiting: false,
    link: textOf(reply.trackingUrl)?.trim() || plain,
    status: shown,
    step,
    usesApp: true,
  };
};
