import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import { matchesText } from "./conditions.js";
import { shadowRootsIn } from "./nodes.js";
import type { Settings } from "./settings.js";
import { isShown } from "./visibility.js";

/** Where an engagement or a badge belongs: a selector, a text, or both. */
export interface ElementRule {
  selector?: string;
  text?: { operator: string; value: string };
}
export const ruleOf = (value: Value): ElementRule | undefined => {
  const fields = fieldsOf(value);
  const selector = textOf(fields.selector) ?? textOf(fields.cssSelector);
  const condition: Fields =
    parseFields(textOf(fields.textRule)) ?? fieldsOf(fields.htmlTextRule);
  const operator = textOf(condition.operator);
  const rule: ElementRule = {};
  if (fields.matchCssSelector && selector) {
    rule.selector = selector;
  }
  if (fields.matchTextRule && operator) {
    rule.text = {
      operator,
      value: String(listOf(condition.values)[0] ?? ""),
    };
  }
  return rule.selector || rule.text ? rule : undefined;
};

/** Find elements. A selector that the browser rejects finds nothing. */
export const findAll = (
  selector: string,
  usesShadowDom: boolean,
  root: ParentNode = document
) => {
  try {
    const roots = usesShadowDom ? [root, ...shadowRootsIn(root)] : [root];
    return roots.flatMap((item) => [...item.querySelectorAll(selector)]);
  } catch {
    return [];
  }
};
const silent = new Set(["head", "meta", "noscript", "script", "style"]);
const isOwn = (element: Element) =>
  element.closest(
    '.apt-guide-popup, [data-apt-disable-selector="true"], [class*="apt-"], [class*="aptr-"]'
  ) !== null;
const byText = ({ operator, value }: NonNullable<ElementRule["text"]>) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { parentElement: parent } = node;
    const text = (node.textContent ?? "").trim();
    if (
      parent &&
      !silent.has(parent.localName) &&
      !isOwn(parent) &&
      matchesText(text, operator, value) &&
      isShown(parent)
    ) {
      return parent;
    }
  }
  return null;
};
/** Find the element of a rule in this page alone. */
export const findRule = (
  { selector, text }: ElementRule,
  usesShadowDom: boolean
): Element | null => {
  if (!selector) {
    return text ? byText(text) : null;
  }
  const found = findAll(selector, usesShadowDom);
  const match = text
    ? found.find((element) =>
        matchesText(
          (element.textContent ?? "").trim(),
          text.operator,
          text.value
        )
      )
    : found[0];
  return match ?? null;
};
/** Find the element of a rule in this page, and otherwise in its frames. */
export const findAnywhere = (rule: ElementRule, settings: Settings) =>
  findRule(rule, settings.is("usesShadowDom")) ??
  settings.findInFrames?.(rule) ??
  null;
