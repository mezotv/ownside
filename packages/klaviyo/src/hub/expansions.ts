import { later } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";

import type { Hub } from "./context.js";
import { drawIcon } from "./icons.js";
import type { IconName } from "./icons.js";
import type { Notice } from "./notices.js";
import { box, picture } from "./parts.js";

const countTime = 600;
const mostPictures = 4;

/** A message beside the button of the hub. */
export const drawBanner = (text: string, sender: string | undefined) =>
  element(
    "span",
    { class: "k-banner" },
    drawIcon("chat", 24),
    element(
      "span",
      { class: "k-banner-text" },
      sender
        ? element("span", { class: "k-banner-sender" }, sender)
        : undefined,
      element("span", { class: "k-banner-words" }, text)
    )
  );

/** How wide the button gets for the favorites that the visitor already had. */
export const favoritesWidth = (count: number) => [150, 220, 290][count] ?? 330;

/** The new favorite beside the ones before it. */
export const drawFavorite = (
  { favorites }: Hub,
  signal: AbortSignal,
  { product }: Extract<Notice, { kind: "favorites" }>
) => {
  const others = favorites.products.filter(({ id }) => id !== product.id);
  const count = element("span", { class: "k-tally" }, String(others.length));
  later(signal, countTime, () => {
    count.textContent = String(others.length + 1);
  });
  return element(
    "span",
    { class: "k-added" },
    count,
    drawIcon("heart", 24, true),
    ...[product, ...others.slice(0, mostPictures)].map(({ image }, index) =>
      picture(image, "", `k-added-picture${index === 0 ? " k-is-new" : ""}`)
    )
  );
};

const bubbleIcons = {
  cart: "cart",
  chat: "chat",
  favorites: "heart",
  product: "cart",
} satisfies Record<Notice["kind"], IconName>;

/** A line above the offer of a product. */
export const drawBubble = (
  { say, settings }: Hub,
  { kind }: Notice,
  onClick: () => void
) => {
  const texts = {
    cart: () =>
      settings.custom("addToCartSuccess") ??
      say("customerHub.toast.addedToCart_2"),
    chat: () => say("customerHub.notifications.newMessage"),
    favorites: () => say("customerHub.notifications.favoriteAdded"),
    product: () => "",
  };
  const node = box(
    "k-alert",
    drawIcon(bubbleIcons[kind], 16),
    element("span", {}, texts[kind]())
  );
  node.setAttribute("role", "button");
  node.setAttribute("tabindex", "0");
  node.addEventListener("click", onClick);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  });
  return node;
};
