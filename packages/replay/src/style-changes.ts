import { absoluteCss } from "./css.js";
import type { Privacy } from "./privacy.js";
import type { StyleChanges } from "./protocol.js";

/** Styles parsed in a document of their own never load anything. */
let inert: Document | undefined;
const parse = (text: string) => {
  inert ??= document.implementation.createHTMLDocument();
  const { style } = inert.createElement("i");
  style.cssText = text;
  return style;
};
const references = (text: string) => text.split("var(").length;

/**
 * Describe a new style attribute by the properties that differ from any earlier value
 * in the same batch. The complete text is returned when it is shorter, or when a
 * shorthand with a variable hides its value from the browser's property list.
 */
export const styleChanges = (
  element: Element,
  text: string,
  earlier: Iterable<string | null>,
  privacy: Privacy
): string | StyleChanges => {
  const allowed = privacy.attribute("style", text, element);
  const { baseURI } = element.ownerDocument;
  const complete = absoluteCss(text, baseURI);
  const now = parse(text);
  const visible = parse(allowed);
  const changes: StyleChanges = {};
  const same: StyleChanges = {};
  for (const value of earlier) {
    const old = parse(value ?? "");
    for (const name of now) {
      const current = now.getPropertyValue(name);
      const priority = now.getPropertyPriority(name);
      if (
        current === old.getPropertyValue(name) &&
        priority === old.getPropertyPriority(name)
      ) {
        same[name] = [current, priority];
      } else if (allowed === text || visible.getPropertyValue(name)) {
        const shown = visible.getPropertyValue(name);
        changes[name] = priority ? [shown, priority] : shown;
      }
    }
    for (const name of old) {
      if (!now.getPropertyValue(name)) {
        changes[name] = false;
      }
    }
  }
  const compact = JSON.stringify(changes);
  return Object.keys(changes).length > 0 &&
    compact.length < complete.length &&
    references(compact + JSON.stringify(same)) === references(complete)
    ? changes
    : absoluteCss(allowed, baseURI);
};
