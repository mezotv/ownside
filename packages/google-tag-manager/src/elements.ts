import { formAction, memberOf } from "@ownside/core/forms";

import { isElement } from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";

// Hidden text must not be reported.
const shownText = (element: HTMLElement) => memberOf(element, "innerText");
/** The words of an element as a visitor reads them. */
export const elementText = (element: Element) => {
  const text = element instanceof HTMLElement ? shownText(element) : "";
  return (text || memberOf(element, "textContent") || "")
    .replaceAll(/\s+/gu, " ")
    .trim();
};

const resolved = (address: string) =>
  URL.canParse(address, document.baseURI)
    ? new URL(address, document.baseURI).href
    : address;
const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
export const tagNameOf = (element: Element) => memberOf(element, "tagName");
export const elementUrl = (element: Element) => {
  const action = attributeOf(element, "formaction");
  if (action !== null) {
    return resolved(action);
  }
  if (element instanceof HTMLFormElement) {
    return formAction(element);
  }
  const address = element.getAttribute("href") ?? element.getAttribute("src");
  return address === null ? "" : resolved(address);
};

/** What every message about an element says. The order is part of the data layer. */
export const describeElement = (
  event: string,
  element: Element,
  triggers: readonly string[]
): LayerRecord =>
  Object.fromEntries<LayerValue>([
    ["event", event],
    ["gtm.element", element],
    ["gtm.elementClasses", attributeOf(element, "class") ?? ""],
    [
      "gtm.elementId",
      attributeOf(element, "for") || attributeOf(element, "id") || "",
    ],
    [
      "gtm.elementTarget",
      attributeOf(element, "formtarget") ||
        attributeOf(element, "target") ||
        "",
    ],
    ["gtm.triggers", triggers.join(",")],
    ["gtm.elementUrl", elementUrl(element)],
  ]);

/** Read an attribute. Fields and boxes answer with their current state. */
export const readAttribute = (element: Element, name: string): LayerValue => {
  if (name === "value" && "value" in element) {
    // SAFETY: Fields, buttons and progress bars keep text or a number here.
    return (element as HTMLInputElement).value;
  }
  if (name === "checked" && element instanceof HTMLInputElement) {
    return element.checked;
  }
  return attributeOf(element, name);
};

export const findElement = ({
  elementId,
  elementSelector,
  selectorType,
}: LayerRecord): Element | null => {
  try {
    return selectorType === "CSS"
      ? document.querySelector(String(elementSelector))
      : document.querySelector(`#${CSS.escape(String(elementId))}`);
  } catch {
    // The selector is not valid.
    return null;
  }
};

export const visiblePercent = (value: LayerValue) => {
  if (!isElement(value) || document.hidden) {
    return 0;
  }
  const { bottom, height, left, right, top, width } = memberOf(
    value,
    "getBoundingClientRect"
  ).call(value);
  const across = Math.min(right, window.innerWidth) - Math.max(left, 0);
  const down = Math.min(bottom, window.innerHeight) - Math.max(top, 0);
  const area = width * height;
  return area > 0
    ? Math.round((Math.max(across, 0) * Math.max(down, 0) * 1000) / area) / 10
    : 0;
};
