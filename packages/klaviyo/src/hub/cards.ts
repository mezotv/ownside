import { isPresent } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { drawIcon } from "./icons.js";
import { box, card, heading, iconButton, paragraph } from "./parts.js";

/** A sentence in the place of a page. */
export const pageLabel = (text: string) =>
  box(
    "k-body",
    paragraph("normal", text, { className: "k-secondary k-center" })
  );

interface ActionCard {
  after?: Child;
  before?: Child;
  className?: string | undefined;
  /** Stands in the place of the title and the text. */
  content?: Child;
  /** Makes the card a link. */
  href?: string | undefined;
  image?: string | undefined;
  imageIsBelow?: boolean;
  onClick?: (() => void) | undefined;
  target?: string | undefined;
  text?: string | undefined;
  title: string;
}

/** A card that leads somewhere. Without a target it only shows something. */
export const actionCard = ({
  after,
  before,
  className = "",
  content,
  href,
  image,
  imageIsBelow = false,
  onClick,
  target,
  text,
  title,
}: ActionCard) => {
  const cover = image
    ? element("img", { alt: title, class: "kl-hub-img k-cover", src: image })
    : undefined;
  const main = box(
    "k-pad",
    box(
      "kl-hub-action-card__main k-row k-gap-12",
      before,
      box(
        "k-grow",
        content ?? heading(5, title, { className: "k-bold" }),
        text === undefined ? undefined : paragraph("small", text)
      ),
      after
    )
  );
  const children = [
    imageIsBelow ? undefined : cover,
    main,
    imageIsBelow ? cover : undefined,
  ].filter(isPresent);
  const classes = `kl-hub-action-card ${className}`.trim();
  if (href === undefined) {
    return card(children, { className: classes, onClick });
  }
  const node = element(
    "a",
    {
      class: `kl-hub-card kl-hub-card-button kl-hub-surface-content k-press ${classes}`,
      href,
      target,
    },
    ...children
  );
  if (/^[#/?]/u.test(href) && node.hasAttribute("href")) {
    node.setAttribute("href", href);
  }
  if (onClick) {
    node.addEventListener("click", onClick);
  }
  return node;
};
export const arrow = () => drawIcon("forward", 16);

/** A text that the visitor can copy. */
export const copyCard = (
  text: string,
  label: string,
  onDone: () => void,
  onFailure: () => void
) => {
  const shown = paragraph("normal", text);
  shown.addEventListener("click", () => {
    getSelection()?.selectAllChildren(shown);
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      onFailure();
      return;
    }
    onDone();
  };
  return card([
    box(
      "k-row k-gap-4 k-copy",
      box("k-grow k-center", shown),
      iconButton(
        "copy",
        label,
        () => {
          void copy();
        },
        {
          className: "k-accent",
          size: "small",
        }
      )
    ),
  ]);
};

/** A card like a paper coupon. */
export const ticket = ({
  action,
  content,
  end,
  icon,
  label,
  name,
  terms,
}: {
  action?: Child;
  content?: Child;
  end?: string | undefined;
  icon?: Child;
  label?: Child;
  name?: string | undefined;
  terms?: Child;
}) =>
  card(
    [
      box(
        "k-ticket",
        box("k-ticket-head", icon, name ? heading(3, name) : undefined, label),
        content ? box("k-ticket-part", content) : undefined,
        action,
        end ? box("k-ticket-note", paragraph("tiny", end)) : undefined,
        terms ? box("k-ticket-note", terms) : undefined
      ),
    ],
    { className: "k-dashed" }
  );

/** A card with a title, such as a part of an order. */
export const infoCard = (
  title: string,
  children: Child[],
  {
    action,
    foot,
    notes = [],
  }: { action?: Child; foot?: Child; notes?: Child[] } = {}
) => {
  const name = heading(4, title);
  return card(
    [
      box(
        "k-pad",
        action ? box("k-row k-between", name, action) : name,
        ...notes
      ),
      box("k-pad", ...children),
      foot ? box("k-pad", foot) : undefined,
    ].filter(isPresent)
  );
};

/** The card that the customer paid with. */
export const paidWith = (text: string) =>
  box("k-row k-gap-8", drawIcon("card", 24), paragraph("normal", text));

/** The last digits of a card number. */
export const lastDigits = (value: string) =>
  value.replaceAll(/\D/gu, "").slice(-4);
