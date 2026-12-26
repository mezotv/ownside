import { isFrame } from "./nodes.js";
import { standInOf } from "./stand-in.js";

const isTransparent = (element: Element) => {
  const { display, opacity, visibility } = window.getComputedStyle(element);
  return (
    display === "none" || visibility !== "visible" || Number(opacity) < 0.1
  );
};
const isInView = (element: Element, { x, y }: { x: number; y: number }) => {
  if (isFrame(element)) {
    const { bottom, left, right, top } = element.getBoundingClientRect();
    return (
      right >= 0 &&
      left <= window.innerWidth &&
      bottom >= 0 &&
      top <= window.innerHeight
    );
  }
  return x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight;
};
const isOwn = (element: Element) =>
  element.closest('body [class*="apt"]') !== null;
const covers = (
  element: Element,
  { x, y }: { x: number; y: number },
  ignoresOwn: boolean
) => {
  const top = document.elementFromPoint(x, y);
  const area = standInOf(element)?.holder ?? element;
  return (
    top !== null &&
    (area.contains(top) ||
      top.contains(area) ||
      top.closest('[data-apt-ignore-visible="true"]') !== null ||
      (ignoresOwn && isOwn(top)))
  );
};
/** Whether an element takes up space that people can see. */
export const isShown = (
  element: Element,
  mustBeInView = false,
  /** Whether what PX itself draws may cover the element. */
  ignoresOwn = false
) => {
  if (isTransparent(element)) {
    return false;
  }
  const area = element.getBoundingClientRect();
  if (area.width + area.height === 0) {
    return false;
  }
  if (!mustBeInView) {
    return true;
  }
  const x = area.left + area.width / 2;
  const y = area.top + area.height / 2;
  return (
    isInView(element, { x, y }) &&
    [area.left, x, area.right].some((across) =>
      [area.top, y, area.bottom].some((down) =>
        covers(element, { x: across, y: down }, ignoresOwn)
      )
    )
  );
};
