import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { icon } from "./icons.js";
import type { Look } from "./look.js";

export const division = (name: string, ...children: Child[]) =>
  element("div", { class: `kl_reviews__${name}` }, ...children);
export const span = (name: string, ...children: Child[]) =>
  element("span", name ? { class: `kl_reviews__${name}` } : {}, ...children);

/** Let a click and the Enter key do the same. */
export const activate = (node: HTMLElement, action: () => void) => {
  node.addEventListener("click", action);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      action();
    }
  });
};

export const button = (
  label: string,
  action?: () => void,
  options: { isOutline?: boolean; name?: string } = {}
) => {
  const node = element(
    "button",
    {
      "aria-label": options.name,
      class: `kl_reviews__button${options.isOutline ? "--outline" : ""}`,
      type: "button",
    },
    label
  );
  if (action) {
    node.addEventListener("click", action);
  }
  return node;
};

export const iconControl = (
  name: Parameters<typeof icon>[0],
  className: string,
  label: string
) =>
  element(
    "button",
    { "aria-label": label, class: className, type: "button" },
    icon(name, 16)
  );

export const verifiedBadge = (look: Look, { verified }: Fields) =>
  verified
    ? span(
        "review__verified",
        icon("verified", 15),
        element("span", {}, look.say("verifiedBuyer"))
      )
    : undefined;

const incentives = new Map([
  ["coupon_or_discount", "couponIncentiveToolTip"],
  ["employee_review", "employeeReviewIncentiveToolTip"],
  ["free_product", "freeProductIncentiveToolTip"],
  ["loyalty_points", "loyaltyPointsIncentiveToolTip"],
  ["other", "otherIncentiveToolTip"],
  ["paid_promotion", "paidPromotionIncentiveToolTip"],
  ["sweepstakes_entry", "sweepstakesIncentiveToolTip"],
]);

let tips = 0;
/** Explain a mark while the pointer or the focus is on it. */
const explain = (owner: HTMLElement, className: string, words: string) => {
  tips += 1;
  const tip = element(
    "div",
    {
      class: className,
      hidden: true,
      id: `kl_reviews_tip_${tips}`,
      role: "tooltip",
    },
    words
  );
  owner.tabIndex = 0;
  owner.setAttribute("aria-describedby", tip.id);
  owner.append(tip);
  for (const name of ["mouseenter", "focus"]) {
    owner.addEventListener(name, () => {
      tip.hidden = false;
    });
  }
  for (const name of ["mouseleave", "blur"]) {
    owner.addEventListener(name, () => {
      tip.hidden = true;
    });
  }
};

/** Say that the customer got something for the review. */
export const incentiveBadge = (look: Look, review: Fields) => {
  const type = textOf(review.incentive_type);
  if (!type) {
    return;
  }
  const badge = span(
    "review__incentive",
    icon("gift", 15),
    element("span", {}, look.say("incentivized"))
  );
  explain(
    badge,
    "kl_review_incentive_tooltip",
    look.say(incentives.get(type) ?? "")
  );
  return badge;
};

export const editedMark = (look: Look) => {
  const mark = span("review__edited", icon("edited", 14, look.say("edited")));
  explain(
    mark,
    "kl_reviews__review__edited__tooltip",
    look.say("editedByReviewer")
  );
  return mark;
};

const shopColors = new Map([
  ["color", { back: "#5433eb", front: "#fff" }],
  ["dark", { back: "#000", front: "#fff" }],
  ["light", { back: "#f0f0f0", front: "#000" }],
]);

/** Mark a review that customers wrote in Shopify's Shop app. */
export const shopBadge = (look: Look, review: Fields) => {
  if (review.syndication_platform !== "shop_app") {
    return;
  }
  const chosen = textOf(look.account.shop_syndication_badge) ?? "light";
  const colors = shopColors.get(chosen) ?? shopColors.get("color");
  const badge = element("div", {
    "aria-label": "Shop",
    class: "kl_reviews__shop_badge",
    role: "img",
  });
  badge.style.setProperty("background", colors?.back ?? "");
  badge.style.setProperty("color", colors?.front ?? "");
  return badge;
};

/** Show or empty a place without touching a node that is already there. */
export const occupy = (place: HTMLElement, node: Node | undefined) => {
  if (place.firstChild !== (node ?? null)) {
    place.replaceChildren(...(node ? [node] : []));
  }
};
