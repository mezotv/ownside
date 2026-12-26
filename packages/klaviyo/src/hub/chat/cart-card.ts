import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { cartOf } from "../cart.js";
import type { Hub } from "../context.js";
import { box, button, card, iconButton, paragraph, picture } from "../parts.js";
import type { Cart } from "../shops/shop.js";
import type { Conversation } from "./conversation.js";
import type { Message } from "./message.js";

const mostPictures = 2;

interface Item {
  image: string | undefined;
  price: number;
  quantity: number;
  title: string;
  variant: string | undefined;
}
interface Content {
  count: number;
  currency: string;
  items: Item[];
  total: number;
}

const fromMessage = (cart: Fields): Content => ({
  count: numberOf(cart.itemCount) ?? 0,
  currency: textOf(cart.currency) ?? "",
  items: listOf(cart.lines)
    .map(fieldsOf)
    .map((line) => ({
      image: textOf(line.imageUrl) || undefined,
      price: numberOf(line.linePrice) ?? 0,
      quantity: numberOf(line.quantity) ?? 0,
      title: textOf(line.title) ?? "",
      variant: textOf(line.variantTitle) || undefined,
    })),
  total: numberOf(cart.totalPrice) ?? 0,
});
const fromStore = ({ currency, lines, total }: Cart): Content => ({
  count: lines.reduce((sum, { quantity }) => sum + quantity, 0),
  currency,
  items: lines.map(({ image, options, price, quantity, title }) => ({
    image: image || undefined,
    price: price * quantity,
    quantity,
    title,
    variant: options.filter((name) => name !== "Default Title").join(" / "),
  })),
  total,
});

const drawPictures = ({ say }: Hub, { items }: Content) => {
  const shown = items.slice(0, mostPictures);
  const more = items.length - shown.length;
  return box(
    "k-row k-stacked",
    ...shown.map(({ image }) => picture(image, "", "k-mini")),
    more > 0
      ? element(
          "span",
          { class: "k-mini k-more-count" },
          say("customerHub.chat.cartCard.moreItems_Ty4sM", { count: more })
        )
      : undefined
  );
};

const drawLines = (hub: Hub, { currency, items }: Content) => {
  const { say } = hub;
  return element(
    "ul",
    { class: "k-cart-lines" },
    ...items.map(({ image, price, quantity, title, variant }) =>
      element(
        "li",
        { class: "k-row k-gap-12" },
        picture(image, "", "k-mini"),
        box(
          "k-grow",
          paragraph("small", title, { className: "k-clip" }),
          paragraph(
            "tiny",
            variant
              ? say("customerHub.chat.cartCard.lineDetails_Gs3nK", {
                  quantity,
                  variant,
                })
              : say("customerHub.chat.cartCard.lineQuantity_Xf8mC", {
                  quantity,
                }),
            { className: "k-secondary" }
          )
        ),
        paragraph("small", hub.formatMoney(price / 100, currency))
      )
    )
  );
};

/** Read the cart again after the page changed it. */
const followStore = (hub: Hub, signal: AbortSignal, read: () => void) => {
  let cancel: (() => void) | undefined;
  const plan = () => {
    cancel?.();
    cancel = later(signal, 300, read);
  };
  hub.events.listen(signal, ({ type }) => {
    if (type === "cart-changed") {
      plan();
    }
  });
  const observer = new PerformanceObserver((list) => {
    if (
      list
        .getEntries()
        .some(({ name }) =>
          /\/cart\/(?:add|change|clear|update)(?:\.js)?$/u.test(
            new URL(name, location.href).pathname
          )
        )
    ) {
      plan();
    }
  });
  observer.observe({ type: "resource" });
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
  plan();
};

/** The cart as the agent left it. Only the newest one follows the cart of the store. */
export const buildCartCard = (
  {
    conversation,
    hub,
    isNewestCart,
    message,
    signal,
  }: {
    conversation: Conversation;
    hub: Hub;
    isNewestCart: boolean;
    message: Message;
    signal: AbortSignal;
  },
  sent: Fields
) => {
  const { reporter, say, settings, shop } = hub;
  const live = cartOf(hub);
  const node = card([], { className: "k-cart-card" });
  let isOpen = false;
  const checkOut = (cart: Cart) => {
    const href =
      settings.store === "shopify"
        ? cart.token && `${location.origin}/checkouts/cn/${cart.token}`
        : cart.checkout;
    if (!href) {
      return;
    }
    return button(say("customerHub.chat.cartCard.checkOut_Nc4hW"), {
      href,
      isFull: true,
      onClick: () =>
        reporter.track("Customer Agent Clicked Checkout", {
          $value: cart.total / 100,
          "Checkout Type": "standard",
          "Conversation ID": conversation.ticketId,
          Currency: cart.currency,
          "Item Count": fromStore(cart).count,
          "Message ID": message.id,
        }),
      opensTab: true,
    });
  };
  const viewCart = () =>
    button(say("customerHub.chat.cartCard.viewCurrentCart_Pj7tL"), {
      isFull: true,
      onClick: () => {
        if (settings.hasCart) {
          hub.go("/cart");
        } else {
          location.assign(shop.cartLink);
        }
      },
      variant: "secondary",
    });
  const draw = () => {
    const cart = isNewestCart ? live.data : undefined;
    const content = cart ? fromStore(cart) : fromMessage(sent);
    const title = say(
      isNewestCart
        ? "customerHub.chat.cartCard.title_Zc5kD"
        : "customerHub.chat.cartCard.previousTitle_Hn2xB"
    );
    if (content.items.length === 0) {
      node.replaceChildren(
        box(
          "k-pad",
          paragraph("normal", title),
          paragraph("small", say("customerHub.chat.cartCard.empty_Vm8tR"))
        )
      );
      return;
    }
    const toggle = iconButton(
      isOpen ? "up" : "down",
      say(
        isOpen
          ? "customerHub.chat.cartCard.collapse_Wq6pJ"
          : "customerHub.chat.cartCard.expand_Bd9rF"
      ),
      () => {
        isOpen = !isOpen;
        draw();
        node.querySelector<HTMLElement>("[aria-expanded]")?.focus();
      },
      { size: "small" }
    );
    toggle.setAttribute("aria-expanded", String(isOpen));
    const action = cart ? checkOut(cart) : undefined;
    node.replaceChildren(
      box(
        "k-pad k-stack k-gap-12",
        box(
          "k-row k-gap-12",
          box(
            "k-grow",
            paragraph("normal", title),
            paragraph(
              "small",
              say("customerHub.chat.cartCard.summary_Rk3vN", {
                count: content.count,
                total: hub.formatMoney(content.total / 100, content.currency),
              }),
              { className: "k-secondary" }
            )
          ),
          isOpen || !isNewestCart ? undefined : drawPictures(hub, content),
          isNewestCart ? toggle : undefined
        ),
        isOpen ? drawLines(hub, content) : undefined,
        ...(isNewestCart ? [action] : [viewCart()])
      )
    );
  };
  if (isNewestCart) {
    live.use(signal, draw);
    followStore(hub, signal, () => {
      void live.refresh();
    });
  }
  draw();
  return node;
};
