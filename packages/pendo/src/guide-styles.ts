import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, listOf, textOf } from "@ownside/core/values";

import type { Config } from "./config.js";

const withoutUnit = new Set([
  "flex",
  "flex-grow",
  "flex-shrink",
  "font-weight",
  "line-height",
  "opacity",
  "order",
  "orphans",
  "widows",
  "z-index",
  "zoom",
]);
const urgent = /\s*!important\s*$/u;
const dashed = (name: string) =>
  name.trim().replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
/** Set styles from data. Bare numbers are pixels. */
export const setStyles = (
  element: HTMLElement,
  styles: Value,
  config?: Config
) => {
  for (const [name, value] of Object.entries(fieldsOf(styles))) {
    const property = dashed(name);
    if (property && value !== undefined && value !== null) {
      const text =
        isNumber(value) && !withoutUnit.has(property)
          ? `${value}px`
          : String(value);
      const isUrgent =
        urgent.test(text) && !config?.flag("disableImportantStyleAttributes");
      element.style.setProperty(
        property,
        text.replace(urgent, "").trim(),
        isUrgent ? "important" : ""
      );
    }
  }
};
const outline = "button:focus";
const isFrame = (selector: string) => /\d+%/u.test(selector);
/** Write the rules of a style node. Rules win over those of the page. */
export const ruleText = (rules: Value): string =>
  listOf(rules)
    .map((rule) => fieldsOf(rule))
    .map(({ selector, styles }) => {
      const name = textOf(selector) ?? "";
      const body = Array.isArray(styles)
        ? ruleText(styles)
        : Object.entries(fieldsOf(styles))
            .map(
              ([property, value]) =>
                `${property}:${String(value)}${isFrame(name) ? ";" : "!important;"}`
            )
            .join("");
      return `${name}{${body}}`;
    })
    .join("");
/** The rules of a style node, or nothing when the page does not want them. */
export const rulesOf = (node: Fields, config: Config): Value[] => {
  if (config.flag("disableGuidePseudoStyles")) {
    return [];
  }
  const rules = listOf(node.css)
    .map((rule) => fieldsOf(rule))
    .filter(({ selector }) => selector !== outline);
  return node.forDarkMode
    ? rules.map((rule) => ({
        ...rule,
        selector: `[data-pendo-dark-mode] ${String(rule.selector)}`,
      }))
    : rules;
};
const styleClass = (stepId: string) => `pendo-style-${stepId}`;
export const styleOf = (text: string, config: Config) => {
  const style = document.createElement("style");
  const nonce = config.text("inlineStyleNonce");
  if (nonce) {
    style.setAttribute("nonce", nonce);
  }
  style.textContent = text;
  return style;
};
/** Add rules for a step to the page, or to the shadow root that holds its guides. */
export const addRules = (
  text: string,
  stepId: string,
  root: Node,
  config: Config
) => {
  if (root instanceof ShadowRoot) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    root.adoptedStyleSheets.push(sheet);
    return () => {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
        (item) => item !== sheet
      );
    };
  }
  const style = styleOf(text, config);
  style.classList.add(styleClass(stepId));
  document.head.append(style);
  return () => style.remove();
};
/** Add rules under one ID. A second call with that ID changes nothing. */
export const addNamedRules = (id: string, text: string, config: Config) => {
  const known = document.querySelector(`#${CSS.escape(id)}`);
  if (known) {
    return () => {
      // The first caller removes the rules.
    };
  }
  const style = styleOf(text, config);
  style.id = id;
  document.head.append(style);
  return () => style.remove();
};
