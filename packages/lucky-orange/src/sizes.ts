const boxes = new Set(["block", "flex", "grid", "flow-root", "table"]);
const smallest = 8;
const wideShare = 0.75;

const isSet = (value: string) =>
  value !== "" && !["auto", "none", "0px"].includes(value);
const pixels = (value: string) => Number(value.replace("px", ""));
const names = (style: string) =>
  new Set(
    style.split(";").map((part) => part.split(":")[0]?.trim().toLowerCase())
  );

/** A width that the page's own styles do not explain. */
const hasOwnWidth = (element: Element, computed: CSSStyleDeclaration) => {
  const width = pixels(computed.width);
  if (!boxes.has(computed.display) || !(width > smallest)) {
    return false;
  }
  const { parentElement } = element;
  const available = parentElement
    ? pixels(getComputedStyle(parentElement).width)
    : 0;
  return !(available > 0 && width / available >= wideShare);
};

/**
 * A recording cannot run the code of a custom element, so its style attribute also gets
 * the size that the element has now. Undefined means that nothing needs to be added.
 */
export const sizedStyle = (element: Element) => {
  if (!element.localName.includes("-") || !element.isConnected) {
    return;
  }
  const style = element.getAttribute("style") ?? "";
  const given = names(style);
  const computed = getComputedStyle(element);
  const added = new Map<string, string>();
  if (!given.has("height")) {
    if (isSet(computed.height)) {
      added.set("height", computed.height);
    }
    if (!given.has("min-height") && isSet(computed.minHeight)) {
      added.set("min-height", computed.minHeight);
    }
  }
  if (
    !given.has("width") &&
    hasOwnWidth(element, computed) &&
    isSet(computed.width)
  ) {
    added.set("width", computed.width);
  }
  if (added.size === 0) {
    return;
  }
  const kept = style
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  return [
    ...kept,
    ...Array.from(added, ([name, value]) => `${name}:${value}`),
  ].join(";");
};
