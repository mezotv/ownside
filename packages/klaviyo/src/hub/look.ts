import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, isText, textOf } from "@ownside/core/values";

import type { HubSettings } from "./settings.js";

type Variables = Record<string, Value>;
const names = [
  "button-border-radius-normal",
  "button-border-radius-small",
  "button-border-radius-tiny",
  "input-border-radius-normal",
  "input-border-radius-small",
  "card-border-radius-normal",
  "card-border-radius-small",
  "toast-border-radius",
  "tabs-border-radius",
  "thumbnail-border-radius",
  "progress-bar-border-radius",
  "chip-border-radius",
  "drawer-inset-border-radius",
];
const corners = new Map<Value, number[]>([
  ["curved", [8, 8, 8, 8, 8, 32, 12, 12, 12, 8, 4, 4, 12]],
  ["rounded", [20, 16, 12, 20, 16, 32, 24, 24, 26, 16, 4, 12, 12]],
]);
const square = 2;

export const cornerOf = (corner: Value) =>
  ({ curved: 8, rounded: 50 })[String(corner)] ?? square;

/** Whether dark lines are readable on a color. */
const isLight = (color: Value) => {
  const probe = document.createElement("canvas").getContext("2d");
  if (!probe || !isText(color)) {
    return true;
  }
  probe.fillStyle = "#ffffff";
  probe.fillStyle = color;
  const parts = (
    /^#(?<red>..)(?<green>..)(?<blue>..)$/u.exec(probe.fillStyle)?.slice(1) ??
    []
  ).map((part) => Number.parseInt(part, 16));
  return parts.length === 0 || Math.max(...parts) + Math.min(...parts) > 255;
};

/** Lines and shades that suit a background. */
export const shades = (background: Value) => {
  const tone = isLight(background) ? 0 : 255;
  const shade = (share: number) => `rgba(${tone}, ${tone}, ${tone}, ${share})`;
  return {
    "border-dark": shade(0.5),
    "border-light": shade(0.05),
    "loading-skeleton-color": shade(0.05),
    "loading-skeleton-highlight-color": shade(0.02),
    "overlay-heavy": shade(0.5),
    "overlay-light": shade(0.05),
    "overlay-medium": shade(0.15),
  };
};

/** The font that a merchant chose, or the one of the page. */
const readFont = (font: Fields, tag: "h1" | "p", usual: number) => {
  if (font.fontFamily !== "inherit") {
    return { family: font.fontFamily, weight: font.fontWeight ?? usual };
  }
  const probe = document.createElement(tag);
  probe.style.setProperty("display", "none");
  document.body.append(probe);
  const { fontFamily, fontWeight } = getComputedStyle(probe);
  probe.remove();
  return {
    family: fontFamily,
    weight: Number(fontWeight) || usual,
  };
};

export const write = (selector: string, variables: Variables) => {
  const lines = Object.entries(variables).flatMap(([name, value]) => {
    const text = isNumber(value) || isText(value) ? String(value) : "";
    // A value cannot leave its declaration.
    return text && !/[;{}]/u.test(text) ? [`--atlas-${name}:${text}`] : [];
  });
  return `${selector}{${lines.join(";")}}`;
};

/** How round the parts of the hub are. An unknown shape has square corners. */
export const radiiOf = (corner: Value): Variables => {
  const radii = corners.get(corner) ?? names.map(() => square);
  return Object.fromEntries(
    names.map((name, index) => [name, `${radii[index] ?? square}px`])
  );
};

/** A color that a merchant wrote with or without its "#". */
export const readHex = (color: Value) => {
  const digits = (textOf(color) ?? "").replace(/^#/u, "");
  if (/^[\da-f]{3}$/iu.test(digits)) {
    return `#${digits.replaceAll(/./gu, "$&$&")}`;
  }
  return /^[\da-f]{6}$/iu.test(digits) ? `#${digits}` : undefined;
};

export const colorsOf = (text: Value, heading: Value) => ({
  "heading-text-primary": heading,
  "heading-text-secondary": `${textOf(heading) ?? ""}80`,
  "text-primary": text,
  "text-secondary": `${textOf(text) ?? ""}80`,
});

/** The look that a merchant chose, under the names that their own styles use. */
export const writeLook = (settings: HubSettings) => {
  const fonts = settings.section("fonts");
  const heading = fieldsOf(fonts.headingFont);
  const paragraph = fieldsOf(fonts.paragraphFont);
  const layout = settings.section("layout");
  const button = settings.section("button");
  const design = settings.section("design");
  const card = fieldsOf(design.card);
  const favorites = settings.section("wishlists");
  const place = fieldsOf(favorites.onsiteAppBlock);
  const placeFont = fieldsOf(place.font);
  const faq = settings.section("faq");
  const faqFont = fieldsOf(faq.appBlockFont);
  const widget = settings.section("widget");
  const headingFont = readFont(heading, "h1", 700);
  const paragraphFont = readFont(paragraph, "p", 400);
  const surface = card.backgroundColor ?? "#ffffff";
  const main = write(":root", {
    ...radiiOf(layout.shape),
    ...colorsOf(paragraph.fontColor, heading.fontColor),
    ...shades(layout.backgroundColor),
    "background-content": surface,
    "background-main": layout.backgroundColor,
    "button-primary": button.color,
    "button-text-transform": button.textTransform ?? "none",
    "faq-fill-color": faq.appBlockFillColor ?? button.color,
    "faq-font-color": faqFont.fontColor ?? "#FFFFFF",
    "faq-font-family": faqFont.fontFamily ?? "inherit",
    "faq-font-weight": faqFont.fontWeight ?? 500,
    "favorites-fill-color": place.fillColor || "rgba(255,255,255,0)",
    "favorites-font-color": placeFont.fontColor,
    "favorites-font-family": placeFont.fontFamily,
    "favorites-font-weight": placeFont.fontWeight,
    "favorites-hub-icon-color": favorites.iconColor || button.color,
    "favorites-icon-color": place.iconColor || placeFont.fontColor,
    "font-family": paragraphFont.family,
    "font-weight-heading": headingFont.weight,
    "font-weight-normal": paragraphFont.weight,
    "heading-font-family": headingFont.family,
    "primary-color": button.color,
    "text-primary-inverse": button.textColor,
    "widget-background-color": widget.iconColor,
    "widget-bottom-spacing": `${settings.size("widget", "bottomSpacing") ?? 0}px`,
    "widget-side-spacing": `${settings.size("widget", "sideSpacing") ?? 0}px`,
    "widget-starting-radius": `${widget.shape ? cornerOf(widget.shape) : 0}px`,
  });
  const content = write(".kl-hub-surface-content", {
    ...colorsOf(
      card.paragraphColor ?? paragraph.fontColor,
      card.headingColor ?? heading.fontColor
    ),
    ...shades(surface),
  });
  return `${main}\n${content}\n${textOf(design.customCss) ?? ""}`;
};
