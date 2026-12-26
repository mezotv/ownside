import { lengthOf } from "./placement.js";
import type { Settings } from "./settings.js";
import { standInOf } from "./stand-in.js";

/** How long a smooth movement of the page takes. */
export const scrollTime = 800;
const nearby = 10;
const marginOf = (element: Element) => {
  const { marginBottom, marginTop } = window.getComputedStyle(element);
  return lengthOf(marginBottom) + lengthOf(marginTop);
};
const isCentered = (area: DOMRect) => {
  const x = area.left + area.width / 2;
  const y = area.top + area.height / 2;
  const middle = (window.innerHeight - marginOf(document.body)) / 2;
  return x >= 0 && x <= window.innerWidth && Math.abs(middle - y) < nearby;
};
/** Whether the page has to move before people see an element in the middle. */
export const needsScroll = (element: Element) =>
  !isCentered(element.getBoundingClientRect());

const places: ScrollLogicalPosition[] = ["start", "end", "nearest"];
const move = (element: Element, settings: Settings, isSmooth: boolean) => {
  const behavior = isSmooth ? "smooth" : "auto";
  if (settings.is("viewAlignedScroll")) {
    const { bottom, height, top } = element.getBoundingClientRect();
    const half = (window.innerHeight - height) / 2;
    const page = Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight
    );
    if (top < half) {
      window.scrollTo({ behavior, left: 0, top: 0 });
      return;
    }
    if (page - (window.scrollY + bottom) < half) {
      window.scrollTo({ behavior, left: 0, top: page });
      return;
    }
  }
  const wanted = settings.text("scrollToArea");
  const block = places.find((place) => place === wanted) ?? "center";
  element.scrollIntoView({ behavior, block });
};
/** Bring an element to the middle of the window. */
export const scrollToElement = (element: Element, settings: Settings) => {
  const standIn = standInOf(element);
  if (standIn) {
    standIn.scroll();
    scrollToElement(standIn.holder, settings);
    return;
  }
  move(element, settings, true);
  setTimeout(() => {
    if (needsScroll(element)) {
      move(element, settings, false);
    }
  }, scrollTime);
};
