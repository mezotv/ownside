import type { Engagement } from "./engagement.js";

const share = (top: number, height: number, visible: number) => {
  const hidden = height - visible;
  return hidden <= 0
    ? 100
    : Math.min(100, Math.round((Math.max(0, top) / hidden) * 100));
};
const areaOf = ({ clientHeight, clientWidth }: Element) =>
  clientHeight * clientWidth;
/** An element that scrolls and fills at least a third of the window. */
const isMainArea = (element: Element) =>
  element.scrollHeight > element.clientHeight &&
  areaOf(element) * 3 >= window.innerWidth * window.innerHeight;

const findMainArea = () =>
  document
    .elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2)
    .filter(
      (element) =>
        element !== document.documentElement &&
        isMainArea(element) &&
        /auto|scroll|overlay/u.test(getComputedStyle(element).overflowY)
    )
    .toSorted((left, right) => areaOf(right) - areaOf(left))[0];

/** Measure how far the visitor scrolled the window, or the main area of an app. */
export const observeScroll = (
  signal: AbortSignal,
  engagement: Engagement,
  mayCapture: () => boolean
) => {
  let area: Element | undefined;
  /** The page fit in the window so far. A later scroll replaces the full depth. */
  let isProvisional = false;
  let { page } = engagement;

  const depthOf = (target: EventTarget | null, isWindow: boolean) => {
    const { scrollHeight } = document.documentElement;
    if (isWindow || scrollHeight > window.innerHeight) {
      return isWindow || isProvisional
        ? share(window.scrollY, scrollHeight, window.innerHeight)
        : undefined;
    }
    if (!area?.isConnected) {
      area =
        findMainArea() ??
        (target instanceof Element && isMainArea(target) ? target : undefined);
    }
    return area
      ? share(area.scrollTop, area.scrollHeight, area.clientHeight)
      : 100;
  };
  const measure = (target: EventTarget | null = null, isWindow = false) => {
    if (page !== engagement.page) {
      ({ page } = engagement);
      area = undefined;
      isProvisional = false;
    }
    const { maxScrollDepth } = engagement;
    if (maxScrollDepth >= 100 && !isProvisional) {
      return;
    }
    const depth = depthOf(target, isWindow);
    const isNews =
      depth !== undefined &&
      (isProvisional ? depth !== maxScrollDepth : depth > maxScrollDepth);
    if (isNews && mayCapture()) {
      engagement.maxScrollDepth = depth;
      isProvisional =
        !isWindow &&
        !area &&
        document.documentElement.scrollHeight <= window.innerHeight;
    }
  };
  const settings = { capture: true, passive: true, signal };
  window.addEventListener(
    "scroll",
    ({ target }) => measure(target, !(target instanceof Element)),
    settings
  );
  window.addEventListener(
    "pointerdown",
    ({ target }) => measure(target),
    settings
  );
  return measure;
};
