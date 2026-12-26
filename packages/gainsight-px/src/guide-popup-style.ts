import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import { isDark, withOpacity } from "./colors.js";
import { addStyles } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import type { GuideStep } from "./guide-steps.js";
import type { Modal } from "./modal.js";
import { outerArea, scopeCss, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const own = ".px-engagement-wrapper-guide";
const pixels = (value: Value) => `${String(value)}px`;
/** The declarations of the first rule with a selector. */
const declarationsOf = (css: string, selector: string) => {
  const start = css.indexOf(selector);
  if (start === -1) {
    return [];
  }
  const open = css.indexOf("{", start);
  return css
    .slice(open + 1, css.indexOf("}", open))
    .split(";")
    .map((rule) => {
      const colon = rule.indexOf(":");
      return {
        name: rule.slice(0, colon).trim(),
        value: rule.slice(colon + 1).trim(),
      };
    })
    .filter(({ name, value }) => name !== "" && value !== "");
};
const partOf = (box: Element, selector: string) =>
  box.querySelector<HTMLElement>(selector);
/** Copy the settings that the account wrote as CSS onto the popup itself. */
const applySettings = (box: HTMLElement, css: string, id: string) => {
  const content = partOf(box, ".apt-step-content");
  const groups = [
    {
      find: (name: string) => (name.startsWith("padding") ? content : box),
      selector: ".px-engagement-global-settings",
    },
    { find: () => box, selector: `.px-step-settings-${id}` },
    {
      find: () => partOf(box, ".px-step-navigation"),
      selector: `.px-step-navigation-settings-${id}`,
    },
  ];
  for (const { find, selector } of groups) {
    for (const { name, value } of declarationsOf(css, selector)) {
      find(name)?.style.setProperty(name, value);
    }
  }
};
const darkScheme = "(prefers-color-scheme: dark)";
export const usesDarkTheme = (theme: Value) =>
  theme === "DARK_THEME" ||
  (theme === "BROWSER_SYSTEM_THEME" && window.matchMedia(darkScheme).matches);

/** Add the style sheets of a guide and of one step. */
export const styleGuide = (
  { content: box }: Modal,
  { content, fields: answer }: Engagement,
  { fields, id }: GuideStep,
  settings: Settings
) => {
  const add = (css: Value, area = own) => {
    const text = textOf(css);
    if (text?.trim()) {
      box.append(styleElement(scopeCss(text, area, outerArea), settings));
    }
  };
  add(content.cssLibraryStyle);
  const areas = { own, shared: ".px-engagement-wrapper" };
  const { coreStyling, engagementCoreStyling, overrideStyling } = content;
  addStyles(box, { coreStyling, engagementCoreStyling }, settings, areas);
  applySettings(box, textOf(engagementCoreStyling) ?? "", id);
  const padding = fieldsOf(fields.paddingSettings);
  const { bottom, left, right, top } = padding;
  const hasPadding = [bottom, left, right, top].every(
    (value) => value !== null
  );
  const body = partOf(box, ".apt-step-content");
  if (isPresent(fields.paddingSettings) && hasPadding && body) {
    body.style.paddingTop = pixels(top || 0);
    body.style.paddingBottom = pixels(bottom || 0);
    const line = `\n${"\t".repeat(5)}`;
    const rules = [
      `padding-left: ${pixels(left || 0)}; `,
      `padding-right: ${pixels(right || 0)}; `,
    ];
    add(
      `#step-${id} .px-div-group { ${line}${rules.join(line)}\n${"\t".repeat(4)}}`
    );
  }
  add(overrideStyling);
  add(
    usesDarkTheme(answer.contentTheme)
      ? content.darkThemeStyle
      : content.lightThemeStyle
  );
  const css = textOf(fields.style);
  add(css, `${own} #step-${id}`);
  const closing = /.px-close-button\s*\{[^}]*\}/u.exec(css ?? "")?.[0];
  if (closing) {
    add(`.aptr-step-close-button-${id}${closing}`);
  }
};

/** Apply the size, the background and the shadow of a step. */
export const paintPopup = (
  { closeButton, content: box }: Modal,
  { borderRadius }: Fields,
  { fields }: GuideStep
) => {
  const { style } = box;
  const { backgroundColor, backgroundFill, backgroundImage } = fields;
  if (backgroundImage) {
    style.backgroundPosition = "center";
    style.backgroundRepeat = "no-repeat";
    style.backgroundSize = "cover";
    style.backgroundImage = `url(${String(backgroundImage)})`;
  }
  if (backgroundColor) {
    style.backgroundColor = backgroundFill
      ? withOpacity(backgroundColor, Number(backgroundFill) / 100)
      : String(backgroundColor);
    if (backgroundFill && isDark(backgroundColor)) {
      closeButton.classList.add("apt-engagement-close-btn-bright");
    }
  }
  const { height, width } = fields;
  if (!fields.autoHeight && height) {
    style.height = pixels(height);
    const body = partOf(box, ".apt-step-content");
    if (body) {
      body.style.height = pixels(height);
    }
  }
  if (width) {
    style.width = pixels(width);
  }
  if (borderRadius) {
    style.borderRadius = pixels(borderRadius);
  }
};
export const addShadow = ({ style }: HTMLElement, value: Value) => {
  const { blur, color, fill, offsetX, offsetY } = fieldsOf(value);
  const sizes = [offsetX, offsetY, blur].map((size) => pixels(size || 0));
  const tint = fill && color ? withOpacity(color, Number(fill) / 100) : "";
  const shadow = `drop-shadow(${[...sizes, tint].join(" ")})`;
  style.setProperty("filter", shadow);
  style.setProperty("-webkit-filter", shadow);
};
