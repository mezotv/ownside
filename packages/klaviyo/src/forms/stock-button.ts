import type { Fields } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { DynamicButton } from "./data.js";
import { findCartButton } from "./product.js";
import { paint, paintShadow, size } from "./theme.js";

const containerId = "klaviyo-bis-button-container";
/** Whether some form already has its button on the page. */
export const hasStockButton = () =>
  document.querySelector(`#${containerId}`) !== null;
const pixels = (value: Fields["key"]) => size(isNumber(value) ? value : 0);

const paintButton = (node: HTMLElement, text: Fields, look: Fields) => {
  const border = fieldsOf(look.border);
  const isNarrow = look.width === "fitToText";
  paint(node, {
    "background-color": look.color ?? "#000000",
    border:
      border.enabled === true
        ? `${size(border.width ?? 1)} ${border.style ?? "solid"} ${border.color ?? "#000000"}`
        : "0",
    "border-radius": size(look.borderRadius ?? 4),
    color: text.fontColor ?? "#FFFFFF",
    cursor: "pointer",
    "font-family": text.fontFamily ?? "inherit",
    "font-size": size(text.fontSize ?? 16),
    "font-style": text.fontStyle,
    "font-weight": text.fontWeight,
    height: size(look.height ?? 44),
    "letter-spacing": size(text.letterSpacing ?? 0),
    padding: isNarrow ? "0 10px" : "0",
    "text-align": "center",
    "text-decoration": text.textDecoration,
    width: isNarrow ? "fit-content" : "100%",
  });
  paintShadow(node, {
    blur: 15,
    color: "#000000",
    ...fieldsOf(look.dropShadow),
  });
};

/** Hide the button of the sold-out product. Returns a function that shows it again. */
const hide = (node: HTMLElement) => {
  const { style } = node;
  const value = style.getPropertyValue("display");
  const priority = style.getPropertyPriority("display");
  style.setProperty("display", "none", "important");
  return () => {
    style.removeProperty("display");
    if (value) {
      style.setProperty("display", value, priority);
    }
    if (style.length === 0) {
      node.removeAttribute("style");
    }
  };
};

/** Put a button for the form at the place of the cart button, or beside it. */
export const placeStockButton = (
  { data }: DynamicButton,
  signal: AbortSignal,
  onClick: () => void
) => {
  const target = findCartButton();
  if (!target) {
    return false;
  }
  const look = fieldsOf(data.buttonStyles);
  const button = element("button", { type: "button" }, textOf(data.label));
  paintButton(button, fieldsOf(data.textStyles), look);
  button.addEventListener("click", onClick);
  const container = element("div", { id: containerId }, button);
  const margin = fieldsOf(look.margin);
  paint(container, {
    flex: look.width === "fitToText" ? undefined : "1",
    margin: [margin.top, margin.right, margin.bottom ?? 10, margin.left]
      .map(pixels)
      .join(" "),
  });
  const isBeside = data.display === "NEXT_TO";
  const show = isBeside ? undefined : hide(target);
  if (isBeside) {
    target.after(container);
  } else {
    target.before(container);
  }
  signal.addEventListener(
    "abort",
    () => {
      container.remove();
      show?.();
    },
    { once: true }
  );
  return true;
};
