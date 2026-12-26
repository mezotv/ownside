import { memberOf } from "@ownside/core/forms";

import type { Side } from "./types.js";

/** Distance to the target, which leaves room for the arrow. */
const gap = 16;
const margin = 4;
const alternatives: Record<Side, Side[]> = {
  bottom: ["top", "left", "right"],
  left: ["right", "top", "bottom"],
  right: ["left", "top", "bottom"],
  top: ["bottom", "left", "right"],
};
export interface Placement {
  /** How far the arrow moves away from the middle to point at the target. */
  arrowOffset: number;
  left: number;
  side: Side;
  top: number;
}
const isVertical = (side: Side) => side === "top" || side === "bottom";

/** Keep a line inside the window. The shift moves the arrow the other way. */
const clamp = (start: number, size: number, limit: number) => {
  const end = limit - size - margin;
  return end >= margin ? Math.min(Math.max(start, margin), end) : start;
};

const placeAt = (
  tip: DOMRect,
  target: DOMRect,
  side: Side
): Placement | undefined => {
  const vertical = isVertical(side);
  const middle = vertical
    ? target.left + (target.width - tip.width) / 2
    : target.top + (target.height - tip.height) / 2;
  const edge = {
    bottom: target.bottom + gap,
    left: target.left - tip.width - gap,
    right: target.right + gap,
    top: target.top - tip.height - gap,
  }[side];
  const [depth, room, length, width] = vertical
    ? [tip.height, innerHeight, tip.width, innerWidth]
    : [tip.width, innerWidth, tip.height, innerHeight];
  if (edge < 0 || edge + depth > room || length + 2 * margin > width) {
    return undefined;
  }
  const start = clamp(middle, length, width);
  const reach = Math.max(length / 2 - gap - margin, 0);
  const arrowOffset = Math.min(Math.max(middle - start, -reach), reach);
  return vertical
    ? { arrowOffset, left: start, side, top: edge }
    : { arrowOffset, left: edge, side, top: start };
};

/** Place a tooltip next to its target, on the wanted side if there is room. */
export const placeTooltip = (tip: DOMRect, target: DOMRect, wanted: Side) => {
  for (const side of [wanted, ...alternatives[wanted]]) {
    const placement = placeAt(tip, target, side);
    if (placement) {
      return placement;
    }
  }
};

const overlaps = (box: DOMRect, area: Omit<DOMRect, "toJSON">) =>
  box.bottom > area.top &&
  box.top < area.bottom &&
  box.right > area.left &&
  box.left < area.right;
/** Whether a target shows in the window and in every area that scrolls. */
export const isInView = (box: DOMRect, scrollers: readonly Element[]) =>
  overlaps(box, new DOMRect(0, 0, innerWidth, innerHeight)) &&
  scrollers.every((area) => overlaps(box, area.getBoundingClientRect()));

/** The parents of an element that scroll. */
export const findScrollers = (target: Element) => {
  const scrollers: Element[] = [];
  let parent = memberOf(target, "parentElement");
  while (parent) {
    const { overflow, overflowX, overflowY } = getComputedStyle(parent);
    if (/auto|scroll/u.test(overflow + overflowX + overflowY)) {
      scrollers.push(parent);
    }
    parent = memberOf(parent, "parentElement");
  }
  return scrollers;
};
