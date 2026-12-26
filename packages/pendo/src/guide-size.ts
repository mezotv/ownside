import { leadingInteger } from "./lengths.js";
import { innerViewport, viewport } from "./visibility.js";

const whole = (text: string | undefined) => leadingInteger(text ?? "") || 0;
const inner = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[id^="pendo-guide-container"]');
const placeOf = (container: HTMLElement) =>
  container.dataset.verticalAlignment ?? "";
/** Leave out the padding and the border, when the size does not count them. */
const contentSize = (
  element: HTMLElement,
  size: number,
  sides: [string, string]
) => {
  const style = window.getComputedStyle(element);
  if (style.boxSizing === "border-box") {
    return size;
  }
  let extra = 0;
  for (const side of sides) {
    extra +=
      whole(style.getPropertyValue(`padding-${side}`)) +
      whole(style.getPropertyValue(`border-${side}-width`));
  }
  return size - extra;
};
const centeredAcross = new Set(["Bottom Aligned", "Centered", "Top Aligned"]);
const rightAligned = new Set([
  "Bottom Right Aligned",
  "Right Aligned",
  "Top Right Aligned",
]);
/** Keep a step inside the width of the window. */
export const fitWidth = (container: HTMLElement) => {
  if (Object.hasOwn(container.dataset, "pendoMobileLayout")) {
    return;
  }
  const { style } = container;
  const content = inner(container);
  const asked = leadingInteger(style.width);
  if (content) {
    content.style.maxWidth = "none";
  }
  style.marginRight = "0px";
  let width = whole(window.getComputedStyle(container).width);
  const place = placeOf(container);
  const isTooltip = place === "Relative to Element";
  const available =
    (isTooltip ? innerViewport() : viewport()).width -
    whole(style.left) -
    whole(style.right);
  if (isTooltip) {
    style.maxWidth = `${available}px`;
  }
  if (available < width) {
    if (content) {
      content.style.maxWidth = `${contentSize(content, available, ["left", "right"])}px`;
    }
    width = available;
  }
  if (Number.isNaN(asked)) {
    return;
  }
  if (centeredAcross.has(place)) {
    style.marginLeft = `-${width / 2}px`;
  } else if (rightAligned.has(place)) {
    style.marginRight = `-${asked - width}px`;
  }
};
const centeredDown = new Set(["Centered", "Left Aligned", "Right Aligned"]);
/** Keep a step inside the height of the window. Longer content scrolls. */
export const fitHeight = (container: HTMLElement) => {
  const { style } = container;
  const content = inner(container);
  const before = style.height;
  const unit = before.endsWith("%") ? "%" : "px";
  const asked = leadingInteger(before);
  const isStatic = Boolean(container.dataset.pendoStaticHeight);
  style.height = "auto";
  if (content && !isStatic) {
    content.style.maxHeight = "none";
  }
  const natural = whole(window.getComputedStyle(container).height);
  const available = viewport().height - whole(style.top) - whole(style.bottom);
  if (available < natural && content) {
    content.style.maxHeight = `${contentSize(content, available, ["top", "bottom"])}px`;
    content.style.overflow = "auto";
  }
  const height = Math.min(natural, available);
  if (height === asked) {
    style.height = before;
    return;
  }
  const next = isStatic && !Number.isNaN(asked) ? asked : height;
  style.height = `${next}${unit}`;
  if (centeredDown.has(placeOf(container))) {
    style.marginTop = `-${Math.min(height, available, next) / 2}px`;
  }
};
