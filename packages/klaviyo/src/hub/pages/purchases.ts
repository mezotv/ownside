import type { Fields } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { buildCarousel } from "../carousel.js";
import type { Hub, PageContext } from "../context.js";
import { drawIcon } from "../icons.js";
import {
  box,
  card,
  cardBone,
  heading,
  inline,
  list,
  listItem,
  paragraph,
  picture,
} from "../parts.js";
import {
  drawSteps,
  isBad,
  presentLines,
  readTracking,
  statusText,
  trackingOf,
} from "./tracking.js";

const thumbs = 4;

const openOrder = (hub: Hub, order: Fields, place: string) => () => {
  const id = idOf(order.id);
  hub.reporter.track("Customer Hub Clicked View Order", {
    Order: order,
    "Order ID": id,
    "Order Name": order.orderName,
    "View Source": place,
  });
  hub.go(`/orders/${id}`, { order });
};

/** One order. Its shipment can be tracked by an app of the merchant. */
export const buildOrderCard = (
  { hub, live }: PageContext,
  order: Fields,
  place: string,
  className?: string
) =>
  live([hub.store.get("tracking"), trackingOf(hub, idOf(order.id))], () => {
    const { say, settings } = hub;
    const { isWaiting, status } = readTracking(hub, order);
    if (isWaiting) {
      return [cardBone()];
    }
    const lines = presentLines(order);
    const image = textOf(lines[0]?.imageUrl);
    const content = box(
      "k-pad",
      box(
        "k-row k-gap-12 k-card-line",
        box(
          "k-grow",
          heading(
            5,
            say(
              statusText(
                status,
                order.sourceName === "pos",
                order.requiresShipping
              )
            ),
            { className: isBad(status) ? "k-negative" : "k-positive" }
          ),
          paragraph(
            "normal",
            say("customerHub.order.name", { orderName: order.orderName })
          ),
          paragraph(
            "small",
            say("customerHub.orders.card.itemCount", { count: lines.length })
          )
        ),
        image ? picture(image, "", "k-picture") : undefined
      ),
      drawSteps(hub, status, order)
    );
    return [
      card([content], {
        className,
        onClick: settings.can("orders")
          ? openOrder(hub, order, place)
          : undefined,
      }),
    ];
  });

/** The newest orders, side by side. */
export const buildRecentOrders = (context: PageContext, place: string) => {
  const { hub, live } = context;
  const { say, store } = hub;
  const query = store.get("recentOrders");
  // Orders show whether their deliveries can be followed.
  void store.get("tracking").load();
  return live([query], (signal) => {
    if (query.status === "loading") {
      return [cardBone()];
    }
    const orders = store.recentOrders;
    const [first] = orders;
    if (!first) {
      return [];
    }
    if (orders.length === 1) {
      return [buildOrderCard(context, first, place)];
    }
    const { controls, track } = buildCarousel(
      say,
      signal,
      orders.map((order) => buildOrderCard(context, order, place, "k-order"))
    );
    return [
      box(
        "k-stack k-gap-16 k-slider",
        box(
          "k-section-bar",
          heading(4, say("customerHub.orders.recent")),
          controls
        ),
        track
      ),
    ];
  });
};

/** The pictures of the products of an order. */
const drawThumbs = (lines: Fields[]) => {
  const pictures = lines
    .map((line) => [textOf(line.imageUrl), textOf(line.name) ?? ""] as const)
    .filter(([source]) => source);
  const shown = pictures.length > thumbs ? thumbs - 1 : thumbs;
  return pictures.length > 1
    ? box(
        "k-mosaic",
        ...pictures
          .slice(0, shown)
          .map(([source, name]) => picture(source, name, "k-tile")),
        pictures.length > shown
          ? inline("tiny", `+${pictures.length - shown}`, {
              className: "k-tile",
            })
          : undefined
      )
    : picture(pictures[0]?.[0], pictures[0]?.[1] ?? "", "k-picture");
};

const buildOrderRow = (
  { hub, live }: PageContext,
  order: Fields
): HTMLElement =>
  live([hub.store.get("tracking"), trackingOf(hub, idOf(order.id))], () => {
    const { say } = hub;
    const { isWaiting, status } = readTracking(hub, order);
    if (isWaiting) {
      return [cardBone()];
    }
    const lines = presentLines(order);
    const item = listItem(
      [
        drawThumbs(lines),
        box(
          "k-grow",
          paragraph(
            "large",
            say(statusText(status, order.sourceName === "pos"))
          ),
          paragraph("small", textOf(order.orderName) ?? "", {
            className: "k-secondary",
          }),
          paragraph(
            "small",
            say("customerHub.orders.card.itemCount", { count: lines.length }),
            { className: "k-secondary" }
          )
        ),
        drawIcon("forward", 16),
      ],
      openOrder(hub, order, "Orders")
    );
    item
      .querySelector("button")
      ?.setAttribute("aria-label", textOf(order.orderName) ?? "");
    return [item];
  });

/** The orders before the recent ones. More of them load as the visitor scrolls. */
export const buildPastOrders = (context: PageContext) => {
  const { hub, live, signal } = context;
  const { client, say, store } = hub;
  const first = store.get("orders");
  const recent = store.get("recentOrders");
  return live([first, recent], () => {
    if (first.status === "loading" || recent.status === "loading") {
      return [];
    }
    const known = new Set(store.recentOrders.map(({ id }) => idOf(id)));
    const rows = list([]);
    const end = box("k-end");
    const add = (reply: Fields) => {
      const orders = listOf(reply.results)
        .filter(isPresent)
        .map(fieldsOf)
        .filter(({ id }) => !known.has(idOf(id)));
      rows.append(...orders.map((order) => buildOrderRow(context, order)));
      return textOf(reply.next) || undefined;
    };
    let next = add(fieldsOf(first.data));
    let isBusy = false;
    if (rows.children.length === 0) {
      return [];
    }
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry?.isIntersecting || !next || isBusy) {
        return;
      }
      isBusy = true;
      try {
        next = add(fieldsOf(await client.follow(next, signal)));
      } catch {
        next = undefined;
      }
      isBusy = false;
      if (next) {
        observer.unobserve(end);
        observer.observe(end);
      } else {
        observer.disconnect();
        end.remove();
      }
    });
    if (next) {
      observer.observe(end);
      signal.addEventListener("abort", () => observer.disconnect(), {
        once: true,
      });
    }
    return [
      box(
        "kl-hub-orders__past",
        heading(4, say("customerHub.forYou.viewPastOrders")),
        rows,
        next ? end : undefined
      ),
    ];
  });
};
