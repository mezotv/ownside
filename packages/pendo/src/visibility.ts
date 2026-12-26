import { memberOf } from "@ownside/core/forms";

/** What people can see of the page. */
export interface Area {
  bottom: number;
  fixed: boolean;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
}
/** The place of an element in the window. */
export const boxOf = (element: Element) =>
  memberOf(element, "getBoundingClientRect").call(element);
const parentAcross = (node: Element): Element | null => {
  const slot = memberOf(node, "assignedSlot");
  if (slot) {
    return slot;
  }
  const root = memberOf(node, "parentNode");
  return root instanceof ShadowRoot
    ? root.host
    : memberOf(node, "parentElement");
};
const ancestors = (element: Element) => {
  const found: Element[] = [];
  for (let node: Element | null = element; node; node = parentAcross(node)) {
    found.push(node);
  }
  return found;
};
export const isFixed = (element: Element) =>
  ancestors(element).some(
    (node) => window.getComputedStyle(node).position === "fixed"
  );
/** The place of an element in whole pixels, from the top of the document. */
export const areaOf = (element: Element): Area => {
  const fixed = isFixed(element);
  const box = boxOf(element);
  const body = boxOf(document.body);
  const moved = window.getComputedStyle(document.body).position !== "static";
  const [across, down] = moved
    ? [-body.left, -body.top]
    : [window.scrollX, window.scrollY];
  const left = Math.round(box.left + (fixed ? 0 : across));
  const top = Math.round(box.top + (fixed ? 0 : down));
  const height = Math.round(box.height);
  const width = Math.round(box.width);
  return {
    bottom: top + height,
    fixed,
    height,
    left,
    right: left + width,
    top,
    width,
  };
};
const hasRoom = (element: Element) => {
  if (element === document.body) {
    return true;
  }
  const { height, width } = boxOf(element);
  return (
    height !== 0 &&
    width !== 0 &&
    window.getComputedStyle(element).visibility !== "hidden" &&
    ancestors(element).every((node) => {
      const { display, opacity } = window.getComputedStyle(node);
      return display !== "none" && Number(opacity) > 0;
    })
  );
};
const clips = (pattern: RegExp, element: Element) => {
  const { display, overflowX, overflowY } = window.getComputedStyle(element);
  return display === "inline"
    ? { across: false, down: false }
    : { across: pattern.test(overflowX), down: pattern.test(overflowY) };
};
const clippersOf = (element: Element, pattern: RegExp) =>
  ancestors(element)
    .slice(1)
    .filter((node) => {
      const { across, down } = clips(pattern, node);
      return (
        node !== document.documentElement &&
        node !== document.body &&
        (across || down)
      );
    });
const isInside = (
  box: Pick<DOMRect, "bottom" | "left" | "right" | "top">,
  holder: Element,
  pattern: RegExp
) => {
  const around = boxOf(holder);
  const { across, down } = clips(pattern, holder);
  return (
    !(down && (box.top >= around.bottom || box.bottom <= around.top)) &&
    !(across && (box.left >= around.right || box.right <= around.left))
  );
};
/** Whether an element takes up room that nothing hides. */
export const isVisible = (element: Element | undefined): boolean => {
  if (!element || !memberOf(element, "isConnected") || !hasRoom(element)) {
    return false;
  }
  if (element === document.body) {
    return true;
  }
  const box = boxOf(element);
  if (
    !clippersOf(element, /hidden/u).every((holder) =>
      isInside(box, holder, /hidden/u)
    )
  ) {
    return false;
  }
  const { bottom, fixed, right } = areaOf(element);
  return fixed ? box.right > 0 && box.bottom > 0 : right > 0 && bottom > 0;
};
/** Whether scrolling the page could make an element visible. */
export const canScrollTo = (element: Element | undefined) => {
  if (!element || !memberOf(element, "isConnected") || !hasRoom(element)) {
    return false;
  }
  const { bottom, left, right, top } = boxOf(element);
  const box = { bottom, left, right, top };
  return clippersOf(element, /auto|scroll|hidden/u).every((holder) => {
    const around = boxOf(holder);
    const { across, down } = clips(/auto|scroll/u, holder);
    if (down) {
      const height = box.bottom - box.top;
      box.bottom = Math.min(
        Math.max(box.top, around.top) + height,
        around.bottom
      );
      box.top = box.bottom - height;
    }
    if (across) {
      const width = box.right - box.left;
      box.right = Math.min(
        Math.max(box.left, around.left) + width,
        around.right
      );
      box.left = box.right - width;
    }
    return isInside(box, holder, /auto|scroll|hidden/u);
  });
};
/** Scroll the parts around an element so that it shows. */
export const scrollHolders = (element: Element) => {
  for (const holder of clippersOf(element, /auto|scroll/u)) {
    const box = boxOf(element);
    const around = boxOf(holder);
    if (box.bottom > around.bottom) {
      holder.scrollTop += box.bottom - around.bottom;
    }
    if (box.top < around.top) {
      holder.scrollTop -= around.top - box.top;
    }
    if (box.right > around.right) {
      holder.scrollLeft += box.right - around.right;
    }
    if (box.left < around.left) {
      holder.scrollLeft -= around.left - box.left;
    }
  }
};
export const viewport = () => ({
  height: window.innerHeight || document.documentElement.clientHeight,
  width: window.innerWidth || document.documentElement.clientWidth,
});
/** The window without its scroll bar. */
export const innerViewport = () => {
  const { height, width } = viewport();
  const inner = document.documentElement.clientWidth;
  return { height, width: inner > 0 && inner < width ? inner : width };
};
