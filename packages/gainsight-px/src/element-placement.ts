import { putStyle } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const gap = 10;
export interface Spot {
  horizontal: string;
  vertical: string;
}
export interface Shift {
  left: number;
  top: number;
}
/** The spots that a popup without a place of its own tries in turn. */
const spots: Spot[] = [
  { horizontal: "right", vertical: "top" },
  { horizontal: "center", vertical: "top" },
  { horizontal: "right", vertical: "center" },
  { horizontal: "right", vertical: "bottom" },
  { horizontal: "center", vertical: "bottom" },
  { horizontal: "left", vertical: "bottom" },
  { horizontal: "left", vertical: "center" },
  { horizontal: "left", vertical: "top" },
];
const isFixed = (element: Element) => {
  for (
    let current: Element | null = element;
    current;
    current = current.parentElement
  ) {
    if (window.getComputedStyle(current).position === "fixed") {
      return true;
    }
  }
  return false;
};
const across = (
  area: DOMRect,
  { horizontal, vertical }: Spot,
  { width }: DOMRect,
  isPoint: boolean
) => {
  const space = vertical === "center" ? gap : 0;
  switch (horizontal) {
    case "left": {
      return isPoint ? area.left : area.left - width - space;
    }
    case "right": {
      return area.left + area.width + (isPoint ? 0 : space);
    }
    default: {
      return Math.abs(area.left + area.width / 2) - (isPoint ? 0 : width / 2);
    }
  }
};
const down = (
  area: DOMRect,
  { vertical }: Spot,
  { height }: DOMRect,
  isPoint: boolean
) => {
  switch (vertical) {
    case "top": {
      return isPoint ? area.top : area.top - height - gap;
    }
    case "bottom": {
      return area.top + area.height + (isPoint ? 0 : gap);
    }
    default: {
      return area.top + area.height / 2 - (isPoint ? 0 : height / 2);
    }
  }
};
export interface PlacementOptions {
  /** Whether the box may lie outside the page. */
  isForced: boolean;
  /** Whether the corner of the box goes on the spot, as hotspots do. */
  isPoint?: boolean;
  /** Move the box with a transform instead of its position. */
  isTransformed?: boolean;
  shift: Shift;
}
/** Put a box next to an element. Returns false when it does not fit there. */
export const placeByElement = (
  box: HTMLElement,
  element: Element,
  spot: Spot,
  { isForced, isPoint, isTransformed, shift }: PlacementOptions,
  settings: Settings
) => {
  const area = element.getBoundingClientRect();
  const size = box.getBoundingClientRect();
  const left = across(area, spot, size, Boolean(isPoint));
  if (!isForced && (left < 0 || left + size.width > window.innerWidth)) {
    return false;
  }
  let top = down(area, spot, size, Boolean(isPoint));
  if (settings.is("supportFixedPosition") && isFixed(element)) {
    box.style.position = "fixed";
  } else {
    top += window.scrollY;
  }
  const { body, documentElement: page } = document;
  const height = Math.max(
    body.offsetHeight,
    page.clientHeight,
    page.scrollHeight,
    page.offsetHeight
  );
  if (!isForced && (top + size.height > height || top < 0)) {
    return false;
  }
  if (!settings.is("enableModalBodyScroll")) {
    top -= Math.max(body.getBoundingClientRect().top, 0);
  }
  if (isTransformed) {
    box.style.transform = `translate3d(${left + shift.left}px, ${top + shift.top}px, 0)`;
    return true;
  }
  box.style.left = `${left + shift.left}px`;
  box.style.top = `${top + shift.top}px`;
  return true;
};
export const placeWhereItFits = (
  box: HTMLElement,
  element: Element,
  options: PlacementOptions,
  settings: Settings
) =>
  spots.find((spot) => placeByElement(box, element, spot, options, settings));

const arrowStyle = "apt-guide-arrow-style";
const arrows = ["top", "right", "bottom", "left"];
const corners = [
  "center",
  "top-center",
  ...["top", "bottom"].flatMap((side) => [`${side}-left`, `${side}-right`]),
];
const nameOf = (side: string) => `apt-guide-arrow-${side}`;
const opposite = new Map(
  Object.entries({ bottom: "top", left: "right", right: "left", top: "bottom" })
);
/** Point the arrow of a popup at its element. */
export const pointArrow = (
  box: HTMLElement,
  { horizontal, vertical }: Spot,
  color: string,
  settings: Settings
) => {
  box.classList.remove(...[...arrows, ...corners].map((side) => nameOf(side)));
  const isBeside = vertical === "center";
  const beside = horizontal === "left" ? "right" : "left";
  const side = isBeside ? beside : (opposite.get(vertical) ?? "left");
  box.classList.add(nameOf(side));
  if (!isBeside) {
    const corner = opposite.get(horizontal);
    if (corner) {
      box.style.setProperty(`border-${side}-${corner}-radius`, "0px");
    }
    box.classList.add(nameOf(corner ? `${side}-${corner}` : "center"));
  }
  const colors = arrows.map((name) =>
    opposite.get(name) === side ? color : "transparent"
  );
  putStyle(
    `.${nameOf(side)}::after{border-color:${colors.join(" ")};}`,
    arrowStyle,
    settings
  );
};
