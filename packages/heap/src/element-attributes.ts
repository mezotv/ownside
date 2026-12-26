import { isVector } from "./dom.js";
import type { Engine } from "./engine.js";
import { longestName, shorten } from "./limits.js";

export const redacted = "heap_redacted";
/** Attributes that carry the state of a library or repeat other facts. */
const ignoredAttributes = new Set([
  "class",
  "data-com.agilebits.onepassword.initial-value",
  "data-com.onepassword.iv",
  "data-ember-action",
  "data-initial-value",
  "data-previous-value",
  "data-react-checksum",
  "data-reactid",
  "id",
  "maxlength",
  "onclick",
  "onsubmit",
  "style",
]);
/** Attributes that the page asked Heap to leave out. */
export const hiddenAttributes = (
  { contentsquare }: Engine,
  element: Element
) => [
  ...(element.attributes
    .getNamedItem("data-heap-redact-attributes")
    ?.value.split(",") ?? []),
  ...contentsquare.sensitiveAttributes(element),
];
const valueOf = (element: Element) =>
  "value" in element ? String(element.value ?? "") : "";
const withoutSeparators = (text: string) => text.replaceAll(/[[\];|\n]/gu, "");

export interface ElementAttribute {
  name: string;
  value: string;
}
/** The attributes that Heap may keep. A copy of the field's value is hidden. */
export const attributesOf = (element: Element): ElementAttribute[] => {
  const current = valueOf(element);
  const isInput = element.tagName === "INPUT";
  return [...element.attributes]
    .filter(({ name }) => {
      if (name.length >= longestName) {
        return false;
      }
      return isVector(element)
        ? name.includes("data-") || name === "aria-label" || name === "href"
        : !(isInput && name === "value");
    })
    .map(({ name, value }) => {
      const text =
        current && value === current && name !== "value" ? redacted : value;
      return {
        name: withoutSeparators(name),
        value: text.length <= longestName ? withoutSeparators(text) : "",
      };
    });
};
export const isIgnoredAttribute = (name: string) => ignoredAttributes.has(name);

/** One attribute for a snapshot property. */
export const attributeValue = (
  engine: Engine,
  element: Element,
  name: string,
  event?: Event
) => {
  const text = element.getAttribute(name);
  if (!text) {
    return "N/A";
  }
  const target = event?.target;
  const isValue =
    (target instanceof Element && valueOf(target) === text) ||
    valueOf(element) === text;
  const isHidden =
    name === "value" ||
    hiddenAttributes(engine, element).includes(name) ||
    (isIgnoredAttribute(name) && name !== "id" && name !== "class");
  return isValue || isHidden ? redacted : shorten(text, longestName);
};
