import { memberOf } from "@ownside/core/forms";

interface Box {
  height: number;
  left: number;
  top: number;
  width: number;
}
const clips = new Set(["hidden", "scroll"]);

const isInside = ({ height, left, top, width }: Box, parent: HTMLElement) =>
  left + 1 <= parent.offsetWidth + parent.scrollLeft &&
  left + width - 1 >= parent.scrollLeft &&
  top + 1 <= parent.offsetHeight + parent.scrollTop &&
  top + height - 1 >= parent.scrollTop;

/** Tell if styles and scroll containers let the visitor see an element. */
export const isVisible = (node: Element) => {
  if (!node.isConnected) {
    return false;
  }
  // SAFETY: Elements outside HTML have no offsets and count as empty boxes.
  let current = node as HTMLElement;
  const box: Box = {
    height: current.offsetHeight,
    left: current.offsetLeft,
    top: current.offsetTop,
    width: current.offsetWidth,
  };
  for (
    let parent = memberOf(current, "parentElement");
    parent;
    parent = memberOf(current, "parentElement")
  ) {
    const { display, opacity, overflow, visibility } =
      getComputedStyle(current);
    if (opacity === "0" || display === "none" || visibility === "hidden") {
      return false;
    }
    if (
      current === node &&
      overflow === "hidden" &&
      (box.height === 0 || box.width === 0)
    ) {
      return false;
    }
    if (
      clips.has(getComputedStyle(parent).overflow) &&
      !isInside(box, parent)
    ) {
      return false;
    }
    if (current.offsetParent === parent) {
      box.left += parent.offsetLeft;
      box.top += parent.offsetTop;
    }
    current = parent;
  }
  return true;
};

/** Tell if the visitor has or had an element in view. */
export const wasInViewport = (node: Element) => {
  const box = node.getBoundingClientRect();
  const { clientHeight, clientWidth } = document.documentElement;
  // SAFETY: Elements outside HTML have no offset, which the check covers.
  const { offsetTop } = node as HTMLElement;
  const passed = box.top < 0 && (!offsetTop || offsetTop + box.height > 0);
  return (
    (box.bottom > 0 || passed) &&
    box.right > 0 &&
    box.left < Math.min(clientWidth, window.innerWidth) &&
    (box.top < Math.min(clientHeight, window.innerHeight) || passed)
  );
};

export const wasSeen = (node: Element) =>
  isVisible(node) && wasInViewport(node);
