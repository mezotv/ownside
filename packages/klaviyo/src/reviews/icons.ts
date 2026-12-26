import type { Fields, Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { nextNumber } from "../forms/ids.js";
import type { Look } from "./look.js";

const namespace = "http://www.w3.org/2000/svg";

type Attributes = Record<string, number | string>;
export const drawn = <Tag extends keyof SVGElementTagNameMap>(
  tag: Tag,
  attributes: Attributes,
  ...children: SVGElement[]
) => {
  const node = document.createElementNS(namespace, tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
};

/** Lines on a square of 24 by 24. */
const lines = {
  check: "M4 13l5 5L20 6",
  close: "M5 5l14 14M19 5L5 19",
  down: "M5 9l7 7 7-7",
  left: "M15 4l-8 8 8 8",
  right: "M9 4l8 8-8 8",
  search: "M17 10a7 7 0 1 1-14 0a7 7 0 0 1 14 0ZM15 15l6 6",
} as const;
/** Filled forms on a square of 24 by 24. */
const solids = {
  edited:
    "M2 22l1.500-7L15 3.500a3.800 3.800 0 0 1 5.500 5.500L9 20.500ZM5 19l3-.500L17 9.500 14.500 7l-9 9Z",
  gift: "M3 8h18v4H3zM4 13h7v8H4zM13 13h7v8h-7zM12 8C8 8 6 6 7 4s4-1 5 4c1-5 4-6 5-4s-1 4-5 4z",
  picture: "M3 5h18v14H3zM5 17h14l-5-7-4 5-2-2z",
  play: "M7 4l13 8-13 8z",
  small:
    "M12 3l2.600 6 6.400.500-5 4.200 1.600 6.300-5.600-3.500L6.400 20 8 13.700 3 9.500 9.400 9z",
  store: "M4 4h16l2 6h-2v10H4V10H2zM9 20h6v-7H9z",
  verified:
    "M12 2a10 10 0 1 1 0 20a10 10 0 0 1 0-20ZM7 11.500L5.500 13l5 5 8-9L17 7.500l-6.500 7.300z",
} as const;
type IconName = keyof typeof lines | keyof typeof solids;

export const icon = (name: IconName, size: number, label?: string) => {
  const mark =
    name in lines
      ? drawn("path", {
          // SAFETY: the name is a key of this table, which the condition checked.
          d: lines[name as keyof typeof lines],
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-width": 2.5,
        })
      : drawn("path", {
          // SAFETY: a name that is not a line is a solid form.
          d: solids[name as keyof typeof solids],
          fill: "currentColor",
          "fill-rule": "evenodd",
        });
  return drawn(
    "svg",
    {
      height: size,
      viewBox: "0 0 24 24",
      width: size,
      ...(label
        ? { "aria-label": label, role: "img" }
        : { "aria-hidden": "true" }),
    },
    mark
  );
};

/** A star with five points. The inner radius decides how sharp it is. */
const starPath = (inner: number) => {
  const points = Array.from({ length: 10 }, (_empty, index) => {
    const radius = index % 2 === 0 ? 9.25 : inner;
    const angle = (Math.PI / 5) * index - Math.PI / 2;
    const across = 10 + radius * Math.cos(angle);
    const down = 10.5 + radius * Math.sin(angle);
    return `${across.toFixed(2)} ${down.toFixed(2)}`;
  });
  return `M${points.join("L")}Z`;
};
const designs = new Map<Value, string>([
  [
    "heart_angled",
    "M10 17.500L2.500 10V5.500L5.500 3H8L10 5L12 3H14.500L17.500 5.500V10Z",
  ],
  [
    "heart_round",
    "M10 17.500C5 14 2 11 2 7.500C2 3 8 1.500 10 6C12 1.500 18 3 18 7.500C18 11 15 14 10 17.500Z",
  ],
  [
    "heart_standard",
    "M10 17.500L3 10.500C1.500 9 1.500 6 3 4.500C5 2.500 8 2.500 10 5C12 2.500 15 2.500 17 4.500C18.500 6 18.500 9 17 10.500Z",
  ],
  ["star_round", starPath(5.3)],
  ["star_sharp", starPath(3.9)],
  ["star_standard", starPath(4.7)],
]);

/** The form that the merchant chose for ratings, on a square of 20 by 20. */
export const designPath = (design: Value) => designs.get(design);

const starSizes = {
  review_star_size: { large: 20, medium: 16, small: 12 },
  star_size: { large: 24, medium: 20, small: 16 },
  summary_star_size: { large: 24, medium: 20, small: 16 },
} as const;
type StarUse = keyof typeof starSizes;

/** Part of a star would look empty or full near its ends, so the range is smaller. */
const coverage = (share: number) => {
  if (share === 0 || share === 1) {
    return share * 100;
  }
  return 30 + share * 40;
};

const buildStar = (look: Look, share: number, size: number) => {
  const design = look.read("star_design");
  const path = designs.get(design);
  if (!path && design !== "circle") {
    return;
  }
  const name = `kl_reviews_star_${nextNumber()}`;
  const covered = coverage(share);
  const stop = (part: "empty" | "fill", offset: number) =>
    drawn("stop", {
      class: `kl_reviews__star--${part}`,
      offset: `${offset}%`,
      "stop-opacity": 1,
    });
  const marks = {
    fill: `url(#${name})`,
    stroke: textOf(look.read("star_border")) ?? "none",
    "stroke-linejoin": "round",
    "stroke-width": 2,
  };
  const kind = { 0: "empty", 100: "full" }[covered] ?? "partial";
  const svg = drawn(
    "svg",
    {
      class: `kl_reviews__${kind}_star`,
      height: size,
      viewBox: "0 0 20 20",
      width: size,
    },
    drawn(
      "defs",
      {},
      drawn(
        "linearGradient",
        { id: name },
        stop("fill", 0),
        stop("fill", covered),
        stop("empty", covered),
        stop("empty", 100)
      )
    ),
    path
      ? drawn("path", { class: "kl_reviews__star", d: path, ...marks })
      : drawn("circle", {
          class: "kl_reviews__circle",
          cx: 10,
          cy: 10,
          r: 7,
          ...marks,
        })
  );
  svg.style.setProperty("width", `${size}px`);
  svg.style.setProperty("height", `${size}px`);
  return svg;
};

const isSize = (value: Value): value is "large" | "medium" | "small" =>
  value === "large" || value === "medium" || value === "small";

export const buildStars = (
  look: Look,
  count: number,
  use: StarUse = "star_size"
) => {
  const chosen: Value = look.read(use);
  const size = starSizes[use][isSize(chosen) ? chosen : "medium"];
  return element(
    "div",
    { "aria-hidden": "true", class: "kl_reviews__stars_badge" },
    ...[0, 1, 2, 3, 4].map((full) =>
      buildStar(look, Math.min(1, Math.max(0, count - full)), size)
    )
  );
};

/** Stars with a text for screen readers. */
export const buildRating = (look: Look, { rating }: Fields, use: StarUse) =>
  element(
    "div",
    {
      "aria-label": look.say("starReview", { rating: String(rating) }),
      role: "img",
    },
    buildStars(look, Number(rating), use)
  );
