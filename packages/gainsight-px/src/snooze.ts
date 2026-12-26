import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { withOpacity } from "./colors.js";
import { styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";
import { keepFocusOn, markTabbable } from "./tabbing.js";

const colorOf = (color: Fields[string], fill: Fields[string]) =>
  Number(fill) > -1 && color
    ? withOpacity(color, Number(fill) / 100)
    : String(color);
/** Write the colors of a navigation button and of the pointer above it. */
export const buttonCss = (button: Fields, name: string) => {
  const rest = [
    `background-color: ${colorOf(button.backgroundColor, button.backgroundFill)};`,
    `color: ${String(button.textColor)};`,
    `border-radius: ${String(button.cornerRadius)}px;`,
    `border-width: ${String(button.borderWidth)}px;`,
    `border-color: ${String(button.borderColor)};`,
  ];
  const hover = [
    `background-color: ${colorOf(button.hoverBackgroundColor, button.hoverBackgroundFill)};`,
    `color: ${String(button.hoverTextColor)};`,
    `border-color: ${String(button.hoverBorderColor)};`,
  ];
  const selector = `.px-step-navigation-${name}`;
  return `${selector} {${rest.join("")}}${selector}:hover {${hover.join("")}}`;
};

/** The button with which people put an engagement off. */
export const createSnooze = (
  options: Fields,
  settings: Settings,
  signal: AbortSignal,
  onSnooze: () => void
) => {
  const label = textOf(options.text) || "Show me later";
  const button = document.createElement("button");
  button.className = "px-step-navigation-snooze";
  button.textContent = label;
  markTabbable(button);
  button.setAttribute("aria-label", label);
  const style = styleElement(buttonCss(options, "snooze"), settings);
  style.id = "px-step-navigation-snooze";
  button.addEventListener("click", onSnooze, { signal });
  keepFocusOn(button, signal);
  return { button, style };
};
