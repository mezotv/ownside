import type { Fields } from "@ownside/core/values";

import { parentOf } from "./nodes.js";
import { lengthOf } from "./placement.js";
import type { Settings } from "./settings.js";

const margin = 5;
const scrolls = /auto|scroll|overlay/u;

/** The side of an element that a box goes to, and how far it moves from there. */
export interface Anchor {
  /** Pixels along the side. */
  along: number;
  /** Pixels away from the element. */
  away: number;
  /** A side, with `-start` or `-end` for one of its corners. */
  placement: string;
}
/** Read a position that the account chose. Tooltips open towards the middle. */
export const anchorOf = (position: Fields, isTooltip: boolean): Anchor => {
  const horizontal = String(position.positionHorizontal).toLowerCase();
  const wanted = String(position.positionVertical).toLowerCase();
  const left = Number(position.positionLeftDelta) || 0;
  const top = Number(position.positionTopDelta) || 0;
  if (wanted === "middle" || wanted === "center") {
    const away = horizontal === "left" ? -left : left;
    return { along: top, away, placement: horizontal };
  }
  const away = wanted === "top" ? -top : top;
  if (horizontal === "center") {
    return { along: left, away, placement: wanted };
  }
  const corner =
    horizontal === (isTooltip ? "left" : "right") ? "end" : "start";
  return { along: left, away, placement: `${wanted}-${corner}` };
};

interface Area {
  bottom: number;
  left: number;
  right: number;
  top: number;
}
const moved = (
  { bottom, left, right, top }: Area,
  origin: { left: number; top: number }
): Area => ({
  bottom: bottom - origin.top,
  left: left - origin.left,
  right: right - origin.left,
  top: top - origin.top,
});
/** The point that the position of a box in the body counts from. */
const originOf = (isFixed: boolean) => {
  const { body } = document;
  if (isFixed) {
    return { left: 0, top: 0 };
  }
  if (window.getComputedStyle(body).position === "static") {
    return { left: -window.scrollX, top: -window.scrollY };
  }
  const { left, top } = body.getBoundingClientRect();
  return { left: left + body.clientLeft, top: top + body.clientTop };
};
const scrollAreaOf = (element: Element) => {
  for (
    let parent = parentOf(element);
    parent && parent.localName !== "body" && parent.localName !== "html";
    parent = parentOf(parent)
  ) {
    const { overflow, overflowX, overflowY } = window.getComputedStyle(parent);
    if (scrolls.test(overflow + overflowX + overflowY)) {
      return parent;
    }
  }
};
const pageArea = (): Area => {
  const { body, documentElement: page } = document;
  const height = Math.max(
    body.offsetHeight,
    body.scrollHeight,
    page.clientHeight,
    page.offsetHeight,
    page.scrollHeight
  );
  const width = Math.max(
    body.offsetWidth,
    body.scrollWidth,
    page.clientWidth,
    page.offsetWidth,
    page.scrollWidth
  );
  const left = -window.scrollX;
  const top = -window.scrollY;
  return { bottom: top + height, left, right: left + width, top };
};
/** Where the box may go: the scrolling part of the page around its element. */
const limitsOf = (element: Element): Area => {
  const parent = scrollAreaOf(element);
  if (!parent) {
    return pageArea();
  }
  const { left, top } = parent.getBoundingClientRect();
  const { clientLeft, clientTop } = parent;
  return {
    bottom: top + parent.clientHeight + clientTop * 2,
    left,
    right: left + parent.clientWidth + clientLeft * 2,
    top,
  };
};
const sizeOf = (box: HTMLElement) => {
  const style = window.getComputedStyle(box);
  const [bottom = 0, left = 0, right = 0, top = 0] = [
    style.marginBottom,
    style.marginLeft,
    style.marginRight,
    style.marginTop,
  ].map((size) => lengthOf(size) || 0);
  return {
    height: box.offsetHeight + top + bottom,
    width: box.offsetWidth + left + right,
  };
};
interface Size {
  height: number;
  width: number;
}
const isAcross = (side: string) => side === "left" || side === "right";
const placeBeside = (
  area: Area,
  { height, width }: Size,
  { along, away, placement }: Anchor
) => {
  const [side = "", corner] = placement.split("-", 2);
  const middle = {
    left: (area.left + area.right) / 2 - width / 2,
    top: (area.top + area.bottom) / 2 - height / 2,
  };
  if (isAcross(side)) {
    return {
      left: side === "left" ? area.left - width - away : area.right + away,
      top: middle.top + along,
    };
  }
  const starts = { end: area.right - width, start: area.left };
  const left =
    corner === "start" || corner === "end" ? starts[corner] : middle.left;
  switch (side) {
    case "top": {
      return { left: left + along, top: area.top - height - away };
    }
    case "bottom": {
      return { left: left + along, top: area.bottom + away };
    }
    // An account that centers a badge both ways gets it below the element.
    default: {
      return { left, top: area.bottom };
    }
  }
};
/** Keep a stretch between two limits. The far limit counts last. */
const within = (start: number, size: number, low: number, high: number) => {
  const kept = Math.max(start, low);
  return start + size > high ? Math.min(kept, high - size) : kept;
};
/** Keep a stretch in touch with another one. */
const touching = (start: number, size: number, low: number, high: number) => {
  const near = start + size < Math.floor(low) ? Math.floor(low) - size : start;
  return Math.min(near, Math.floor(high));
};
/** Leave room for the arrow of a tooltip to point at its element. */
const reaching = (
  start: number,
  size: number,
  arrow: number,
  [low, high]: [number, number]
) => {
  const near = Math.min(start, high - arrow);
  return low + arrow > start + size ? near + low + arrow - start - size : near;
};
const rounded = (
  left: number,
  placement: string,
  width: number,
  target: number
) => {
  const isOdd = Math.round(width) % 2 !== 0;
  const isTargetOdd = Math.round(target) % 2 !== 0;
  if (placement.includes("-") || isAcross(placement)) {
    return Math.round(left);
  }
  if (isOdd !== isTargetOdd) {
    return Math.floor(left);
  }
  return Math.round(isOdd ? left - 1 : left);
};
const pointAt = (
  arrow: HTMLElement,
  side: string,
  { left, top }: { left: number; top: number },
  size: Size,
  area: Area
) => {
  const isSide = isAcross(side);
  const length = isSide ? arrow.offsetHeight : arrow.offsetWidth;
  const middle = isSide
    ? (area.top + area.bottom) / 2 - top
    : (area.left + area.right) / 2 - left;
  const space = (isSide ? size.height : size.width) - length;
  const shift = Math.max(Math.min(space, middle - length / 2), 0);
  arrow.style.left = isSide ? "" : `${Math.round(shift)}px`;
  arrow.style.top = isSide ? `${Math.round(shift)}px` : "";
};

export interface PopperOptions extends Anchor {
  arrow?: HTMLElement | undefined;
  /** Room for a gap between the element and the box. */
  distance?: number;
  isFixed?: boolean;
}
/** Put a box beside an element. Returns whether the element is out of view. */
export const placePopper = (
  box: HTMLElement,
  element: Element,
  { arrow, distance = 0, isFixed = false, ...anchor }: PopperOptions,
  settings: Settings
) => {
  const origin = originOf(isFixed);
  const area = moved(element.getBoundingClientRect(), origin);
  const [side = ""] = anchor.placement.split("-", 1);
  const outer = moved(limitsOf(element), origin);
  const room = (name: string) => margin + (name === side ? distance : 0);
  const limits: Area = {
    bottom: outer.bottom - room("bottom"),
    left: outer.left + room("left"),
    right: outer.right - room("right"),
    top: outer.top + room("top"),
  };
  const size = sizeOf(box);
  const { height, width } = size;
  const spot = placeBeside(area, size, anchor);
  let left = within(spot.left, width, limits.left, limits.right);
  let top = within(spot.top, height, limits.top, limits.bottom);
  if (side === "top" || side === "bottom") {
    left = touching(left, width, area.left, area.right);
  } else {
    top = touching(top, height, area.top, area.bottom);
  }
  if (arrow) {
    if (isAcross(side)) {
      const range: [number, number] = [area.top, area.bottom];
      top = reaching(top, height, arrow.offsetHeight, range);
    } else {
      const range: [number, number] = [area.left, area.right];
      left = reaching(left, width, arrow.offsetWidth, range);
    }
    pointAt(arrow, side, { left, top }, size, area);
  }
  const across = rounded(left, anchor.placement, width, area.right - area.left);
  const down = Math.round(top);
  const { style } = box;
  style.position = isFixed ? "fixed" : "absolute";
  style.left = "0px";
  style.top = "0px";
  style.willChange = "transform";
  if (settings.is("enableModalBodyScroll")) {
    style.transform = `translate3d(${across}px, ${down}px, 0)`;
  } else {
    const shift = Math.max(document.body.getBoundingClientRect().top, 0);
    style.transform = `translate(${left}px, ${top - shift}px)`;
  }
  box.setAttribute("x-placement", anchor.placement);
  const isOut =
    area.bottom < limits.top ||
    area.left > limits.right ||
    area.top > limits.bottom ||
    area.right < limits.left;
  if (isOut) {
    box.setAttribute("x-out-of-boundaries", "");
  } else {
    box.removeAttribute("x-out-of-boundaries");
  }
  return isOut;
};
