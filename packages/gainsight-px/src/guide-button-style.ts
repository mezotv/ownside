import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import { withOpacity } from "./colors.js";
import { putStyle } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const pixels = (value: Value) => `${String(value)}px`;
const sides = ["top", "right", "bottom", "left"];
/** Write paddings of an account, unless none of them is set. */
export const paddingOf = (value: Value) => {
  const padding = fieldsOf(value);
  return isPresent(value) && sides.some((side) => padding[side] !== null)
    ? sides.map((side) => pixels(padding[side] || 0)).join(" ")
    : undefined;
};
const colorOf = (color: Value, fill: Value) =>
  isPresent(fill) ? withOpacity(color, Number(fill) / 100) : String(color);
const known = (value: Value) => (value === "unset" ? "" : value);

const own = [
  "background-color",
  "color",
  "border-radius",
  "padding",
  "border",
  "font-family",
  "font-size",
  "line-height",
  "font-style",
  "font-weight",
  "text-decoration",
];
const brand = "px-brand-kit-button";
/** Let a class of the brand kit decide how a button looks. */
const useClass = (button: HTMLElement, name: string) => {
  button.classList.remove(
    ...[...button.classList].filter((item) => item.startsWith(brand))
  );
  if (name) {
    button.classList.add(name);
    for (const property of own) {
      button.style.removeProperty(property);
    }
  }
};
const setFont = ({ style }: HTMLElement, look: Fields, general: Fields) => {
  const font = fieldsOf(look.fontSettings);
  const { fontSize } = font;
  const isOwn =
    Boolean(look.shouldOverrideGlobalSettings) && fontSize && fontSize !== "0";
  style.fontFamily =
    font.fontFamily === "inherit"
      ? "inherit"
      : `${String(font.fontFamily)}, Helvetica`;
  style.fontSize = pixels(
    isOwn ? fontSize : fieldsOf(general.fontSettings).fontSize || 14
  );
  style.lineHeight = pixels(fontSize);
  style.fontStyle = font.itallic ? "italic" : "unset";
  style.fontWeight = font.bold ? "700" : "unset";
  style.textDecoration = font.underlined ? "underline" : "unset";
};
export interface ButtonLook {
  /** The look of this kind of button in the whole guide. */
  general: Fields;
  hasTheme: boolean;
  id: string;
  /** The look of the button in one step. */
  step: Fields;
}
/** Give a navigation button the colors, the border and the font of the account. */
export const paintButton = (
  button: HTMLElement,
  { general, hasTheme, id, step }: ButtonLook,
  footer: Element,
  settings: Settings
) => {
  const isOwn = Boolean(step.shouldOverrideGlobalSettings);
  const name =
    textOf(step.className) || (isOwn ? "" : textOf(general.className)) || "";
  const applied = hasTheme ? name : "";
  useClass(button, applied);
  if (applied) {
    return;
  }
  const look = isOwn ? step : general;
  const { style } = button;
  style.backgroundColor = colorOf(
    look.backgroundColor || "#ffffff",
    look.backgroundFill
  );
  style.color = String(look.textColor || "#000000");
  style.borderRadius = pixels(look.cornerRadius ?? 0);
  style.padding = paddingOf(look.buttonPaddingSettings) ?? style.padding;
  const width = pixels(look.borderWidth || 0);
  style.border = `${width} solid ${String(look.borderColor || "#000")}`;
  if (look.fontSettings) {
    setFont(button, look, general);
  }
  const background = known(look.hoverBackgroundColor);
  const rules = [
    `color: ${String(known(look.hoverTextColor))} !important;`,
    `background-color: ${background === "" ? "" : colorOf(background, look.hoverBackgroundFill)} !important;`,
    `border: ${width} solid ${String(look.hoverBorderColor)} !important;`,
  ];
  const indent = `\n${" ".repeat(12)}`;
  putStyle(
    `.${id}:hover {${indent}${rules.join(indent)}\n${" ".repeat(8)}}`,
    id,
    settings,
    footer
  );
};
/** The simple look of older guides: one color for all buttons. */
export const paintPlainButton = (
  { style }: HTMLElement,
  { backgroundColor, backgroundFill, backgroundRadius, labelColor }: Fields
) => {
  if (backgroundColor) {
    style.backgroundColor = String(backgroundColor);
  }
  if (backgroundFill) {
    style.backgroundColor = colorOf(backgroundColor, backgroundFill);
  }
  if (backgroundRadius) {
    style.borderRadius = pixels(backgroundRadius);
  }
  if (labelColor) {
    style.color = String(labelColor);
  }
};
const fillOf = (color: Value, fill: Value) =>
  Number(fill) > -1 ? withOpacity(color, Number(fill) / 100) : String(color);
/** The first style sheet of a button that skips a guide or puts it off. */
export const plainCss = (button: Fields, id: string) => {
  const rest = [
    `background-color: ${fillOf(button.backgroundColor, button.backgroundFill)};`,
    `color: ${String(button.textColor)};`,
    `border-radius: ${pixels(button.cornerRadius)};`,
  ];
  const hover = [
    `background-color: ${fillOf(button.hoverBackgroundColor, button.hoverBackgroundFill)};`,
    `color: ${String(button.hoverTextColor)};`,
  ];
  return `.${id} {${rest.join("")}}.${id}:hover {${hover.join("")}}`;
};
