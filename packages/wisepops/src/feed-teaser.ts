import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import type { FeedActions } from "./feed-actions.js";
import type {
  CtaContent,
  EmailContent,
  FeedNotification,
  OneClickContent,
  ProductsContent,
  PushContent,
} from "./feed-model.js";
import {
  button,
  drawing,
  openLink,
  picture,
  pictureAddress,
  plainText,
  rich,
  spokenText,
} from "./feed-parts.js";

const shownProducts = 5;
const pushText =
  "Turn on the push notifications to receive the latest news and updates.";
const read = "teaser--read";
const unread = "Unread notification";
const labelOf = (clicked: boolean, spoken: string) =>
  `${clicked ? "Notification" : unread}: ${spoken}`.trim();

interface TeaserParts {
  children: Child[];
  href?: string;
  spoken: (string | undefined)[];
  variant: string;
}
/** A teaser looks like a link and works like a button. */
const createTeaser = (
  { clicked, content }: FeedNotification,
  { children, href = "#", spoken, variant }: TeaserParts,
  onClick: () => void
) => {
  const text = spoken
    .map((part) => (part ? spokenText(part) : ""))
    .filter(Boolean)
    .join(" ");
  const node = element(
    "a",
    {
      "aria-label": labelOf(clicked, text),
      class: `teaser ${variant}${clicked ? ` ${read}` : ""}`,
      "data-kind": content.kind,
      role: "button",
    },
    ...children
  );
  // Styles of the account may look for the address as it was written.
  node.setAttribute("href", href);
  node.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  });
  return node;
};
/** Remove the unread mark without a new element, so that the focus stays. */
export const showAsRead = (item: Element | null | undefined) => {
  const teaser = item?.querySelector<HTMLElement>(".teaser");
  if (teaser && !teaser.classList.contains(read)) {
    teaser.classList.add(read);
    teaser.setAttribute(
      "aria-label",
      (teaser.getAttribute("aria-label") ?? "").replace(unread, "Notification")
    );
    teaser.querySelector(".teaser__dot")?.remove();
  }
};
const dot = ({ clicked }: FeedNotification) =>
  clicked ? null : element("div", { class: "teaser__dot" });
const arrow = () =>
  element("div", { class: "teaser__arrow" }, drawing("arrow"));
const image = ({ alt, path }: { alt: string; path: string }) =>
  path ? picture("teaser__image", pictureAddress(path), alt) : null;

const messageTeaser = (
  notification: FeedNotification,
  { teaser, title }: CtaContent | EmailContent,
  open: () => void
) =>
  createTeaser(
    notification,
    {
      children: [
        dot(notification),
        image(teaser.image),
        element(
          "div",
          { class: "teaser__content" },
          title ? element("span", { class: "teaser__title" }, title) : null,
          rich("span", "teaser__message", teaser.message)
        ),
        arrow(),
      ],
      spoken: [title, teaser.message],
      variant: "teaser--default",
    },
    open
  );
const linkTeaser = (
  notification: FeedNotification,
  content: OneClickContent,
  finish: () => void
) => {
  const { button: label, link, target, teaser } = content;
  return createTeaser(
    notification,
    {
      children: [
        dot(notification),
        image(teaser.image),
        element(
          "div",
          { class: "teaser__content" },
          rich("span", "teaser__message", teaser.message),
          label ? button(label) : null
        ),
      ],
      href: (link && safeLink(link) && link) || "#",
      spoken: [teaser.message, label],
      variant: "teaser--one-click",
    },
    () => {
      finish();
      if (link) {
        openLink(link, target);
      }
    }
  );
};
export const countedTitle = (
  { title }: ProductsContent,
  { products }: FeedNotification
) => title.replaceAll("{PRODUCT_COUNT}", String(products.length));
const productsTeaser = (
  notification: FeedNotification,
  content: ProductsContent,
  open: () => void
) => {
  const title = countedTitle(content, notification);
  const images = notification.products.slice(0, shownProducts).map((product) =>
    product.image
      ? picture("teaser__grid-image", product.image, plainText(product.title))
      : element("div", {
          class: "teaser__grid-image teaser__grid-image--placeholder",
        })
  );
  return createTeaser(
    notification,
    {
      children: [
        element(
          "div",
          { class: "teaser__content-wrapper" },
          element(
            "div",
            { class: "teaser__content" },
            rich("span", "teaser__message", title)
          ),
          arrow()
        ),
        element(
          "div",
          { class: "teaser__images-wrapper" },
          dot(notification),
          element("div", { class: "teaser__grid-images" }, ...images)
        ),
      ],
      spoken: [title],
      variant: "teaser--recommendations",
    },
    open
  );
};
const pushTeaser = (
  notification: FeedNotification,
  { allow, askAgain, deny, message }: PushContent,
  { actions, index }: { actions: FeedActions; index: number }
) =>
  element(
    "div",
    { class: "teaser teaser--push-prompt" },
    rich("span", "teaser__message", message ?? pushText),
    element(
      "div",
      { class: "teaser__buttons" },
      button(allow ?? "Allow", {}, async () => {
        if (await actions.push.request()) {
          actions.reports.completed(notification, index, { action: "allow" });
          actions.push.hidePrompt(null);
          actions.hide(index);
        }
      }),
      button(deny ?? "Skip for now", { variant: "secondary" }, () => {
        actions.push.hidePrompt(askAgain);
        actions.hide(index);
      })
    )
  );

/** Draw one entry of the list. */
export const teaserFor = (
  notification: FeedNotification,
  index: number,
  actions: FeedActions
) => {
  const { content } = notification;
  const open = () => actions.open(index);
  switch (content.kind) {
    case "one_click": {
      return linkTeaser(notification, content, () => {
        actions.markClicked(notification, index);
        actions.complete(notification, index);
        actions.whenCompleted(notification);
      });
    }
    case "push_prompt": {
      return pushTeaser(notification, content, { actions, index });
    }
    case "ai_recommendations": {
      return productsTeaser(notification, content, open);
    }
    default: {
      return messageTeaser(notification, content, open);
    }
  }
};
