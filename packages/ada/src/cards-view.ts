import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { Card, QuickReply } from "./messages.js";
import type { RepliesOptions } from "./replies-view.js";
import { action, setText, status } from "./ui.js";
import type { Ui } from "./ui.js";

export const nameOf = (reply: QuickReply) =>
  reply.label || reply.card?.title || (reply.value ?? "");

const cardLink = (
  ui: Ui,
  { title }: Card,
  { label, url }: { label: string; url: string }
) =>
  element(
    "a",
    {
      "aria-label": `${label} ${title}, ${ui.text("LINK_OPENS_IN_NEW_TAB")}`,
      class: "button outlined wide",
      href: url,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    label
  );

const renderCard = (ui: Ui, options: RepliesOptions, reply: QuickReply) => {
  const { disabled, message } = options;
  const choose = () => ui.engine.sending.answerReply(message, reply);
  const card = reply.card ?? { title: nameOf(reply) };
  const { buttonLabel, description, image, link, title } = card;
  const content: Child[] = [
    image &&
      element("img", {
        alt: image.alt,
        class: "card-image",
        loading: "lazy",
        src: image.url,
      }),
    element("span", { class: "card-title" }, title),
    " ",
    description
      ? element("span", { class: "card-detail" }, description)
      : undefined,
  ];
  if (!buttonLabel && !link) {
    return action({ className: "card", disabled, onClick: choose }, ...content);
  }
  const button = buttonLabel
    ? action(
        {
          className: "button primary",
          disabled,
          label: `${buttonLabel} ${title}`,
          onClick: choose,
        },
        buttonLabel
      )
    : undefined;
  return element(
    "div",
    { class: "card" },
    ...content,
    element(
      "div",
      { class: "card-actions" },
      button,
      link && cardLink(ui, card, link)
    )
  );
};

/** Where the list has to scroll to for a card. The ones in between are centered. */
const offsetOf = (list: HTMLElement, view: HTMLElement, index: number) => {
  const { lastElementChild } = list;
  const box = list.getBoundingClientRect();
  const { left, right } = view.getBoundingClientRect();
  const isRtl = getComputedStyle(list).direction === "rtl";
  const padding = 12;
  const toLeft = left - box.left - padding;
  const toRight = right - box.right + padding;
  if (index === 0) {
    return isRtl ? toRight : toLeft;
  }
  if (view === lastElementChild) {
    return isRtl ? toLeft : toRight;
  }
  return (toLeft + toRight) / 2;
};

/** Cards stand side by side, with buttons that move from one to the next. */
export const renderCards = (
  ui: Ui,
  options: RepliesOptions,
  replies: QuickReply[]
): Child[] => {
  const { draft } = options;
  const { text } = ui;
  const views = replies.map((reply) => renderCard(ui, options, reply));
  const total = views.length;
  const list = element(
    "div",
    { "aria-label": text("CARD_OPTIONS"), class: "cards", role: "group" },
    ...views
  );
  const position = () =>
    text("CARD_POSITION", { current: draft.card + 1, total });
  const current = element("span");
  const spoken = element("span", { class: "sr" });
  const moved = status();
  const move = (step: number) => {
    const index = Math.max(0, Math.min(total - 1, draft.card + step));
    const view = views[index];
    if (view) {
      const isReduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      list.scrollBy({
        behavior: isReduced ? "instant" : "smooth",
        left: offsetOf(list, view, index),
      });
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    show(index);
  };
  const back = action({
    className: "round",
    focus: "card-back",
    icon: "back",
    label: text("PREVIOUS_OPTION"),
    onClick: () => move(-1),
  });
  const forward = action({
    className: "round",
    focus: "card-next",
    icon: "forward",
    label: text("NEXT_OPTION"),
    onClick: () => move(1),
  });
  const steps = element(
    "div",
    { class: "card-steps" },
    back,
    element(
      "div",
      { "aria-hidden": "true", class: "card-position" },
      current,
      element("span", {}, "/"),
      element("span", {}, String(total))
    ),
    spoken,
    moved,
    forward
  );
  const show = (index: number) => {
    const isNew = index !== draft.card;
    const reply = replies[index];
    draft.card = index;
    setText(current, String(index + 1));
    setText(spoken, position());
    if (isNew && reply) {
      setText(moved, `${position()}: ${reply.card?.title ?? nameOf(reply)}`);
    }
    // The focus moves on when the button under it goes away.
    if (index === 0 && back.matches(":focus")) {
      forward.focus();
    } else if (index === total - 1 && forward.matches(":focus")) {
      back.hidden = false;
      back.focus();
    }
    back.hidden = index === 0;
    forward.hidden = index === total - 1;
  };
  list.addEventListener("scrollend", () => {
    const distances = views.map((view, index) =>
      Math.abs(offsetOf(list, view, index))
    );
    show(distances.indexOf(Math.min(...distances)));
  });
  show(Math.min(draft.card, total - 1));
  steps.hidden = total < 2;
  new ResizeObserver(() => {
    steps.hidden = total < 2 || list.scrollWidth <= list.clientWidth;
  }).observe(list);
  return [list, steps];
};
