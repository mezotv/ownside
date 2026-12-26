import { element } from "@ownside/widget/dom";

import { icon } from "../reviews/icons.js";
import { buildCard } from "./card.js";
import type { CardContext } from "./card.js";
import type { Product } from "./products.js";

const name = "klaviyo-product-recs";
const quiet = 100;

const createArrow = (kind: "left" | "right", label: string) =>
  element("button", { "aria-label": label, type: "button" }, icon(kind, 16));

/** A heading and a row of products that the visitor can move. */
export const buildView = (
  context: CardContext,
  heading: string,
  products: readonly Product[]
) => {
  const { signal } = context;
  const cards = products.map((product) => buildCard(context, product));
  const row = element("div", { class: `${name}-row` }, ...cards);
  const back = createArrow("left", "Previous");
  const forward = createArrow("right", "Next");
  let target: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    const rest = row.scrollWidth - row.scrollLeft - row.clientWidth;
    back.disabled = row.scrollLeft <= 0;
    forward.disabled = Math.abs(rest) <= 1;
  };
  /** The first card on that side that does not show whole. */
  const hiddenCard = (step: -1 | 1) => {
    const edge = row.getBoundingClientRect();
    const indexes = [...cards.keys()];
    return step > 0
      ? indexes.find(
          (index) =>
            (cards[index]?.getBoundingClientRect().right ?? 0) > edge.right + 1
        )
      : indexes.findLast(
          (index) =>
            (cards[index]?.getBoundingClientRect().left ?? 0) < edge.left - 1
        );
  };
  const move = (step: -1 | 1) => {
    const index = target === undefined ? hiddenCard(step) : target + step;
    const card = index === undefined ? undefined : cards[index];
    if (card) {
      target = index;
      card.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  back.addEventListener("click", () => move(-1));
  forward.addEventListener("click", () => move(1));
  row.addEventListener(
    "scroll",
    () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        target = undefined;
      }, quiet);
      update();
    },
    { passive: true, signal }
  );
  const observer = new ResizeObserver(update);
  observer.observe(row);
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      observer.disconnect();
    },
    { once: true }
  );
  return element(
    "div",
    {},
    element(
      "div",
      { class: `${name}-header` },
      element("h2", { class: `${name}-heading` }, heading),
      element("div", { class: `${name}-arrows` }, back, forward)
    ),
    element("div", { class: `${name}-grid` }, row)
  );
};
