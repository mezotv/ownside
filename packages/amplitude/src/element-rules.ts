import { attributeOf, closestOf, matchesSelector } from "./dom.js";
import { isListed, projectPattern } from "./environment.js";
import type { ActionType, ElementOptions, UrlRule } from "./options.js";

export const defaultSelectors = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "video",
  "audio",
  '[contenteditable="true" i]',
  "[data-amp-default-track]",
  ".amp-default-track",
];
export const defaultActionClicks = [
  "div",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
];
const fields = "input, select, textarea";
const secretTypes = new Set(["hidden", "password"]);

export interface PageRules {
  pageUrlAllowlist?: UrlRule[] | undefined;
  pageUrlExcludelist?: UrlRule[] | undefined;
}
export const isPageWanted = ({
  pageUrlAllowlist = [],
  pageUrlExcludelist = [],
}: PageRules) =>
  !isListed(location.href, pageUrlExcludelist) &&
  (pageUrlAllowlist.length === 0 || isListed(location.href, pageUrlAllowlist));

export interface Rules extends PageRules {
  shouldTrackEventResolver?:
    | ElementOptions["shouldTrackEventResolver"]
    | undefined;
}
/** Whether actions on this page may be reported. A resolver replaces the page rules. */
export const isActionPage = (rules: Rules) =>
  rules.shouldTrackEventResolver !== undefined || isPageWanted(rules);
/** Decide whether an action on an element may be reported. */
export const createFilter =
  (rules: Rules, selectors: readonly string[]) =>
  (action: ActionType, element: Element) => {
    if (rules.shouldTrackEventResolver) {
      return rules.shouldTrackEventResolver(action, element);
    }
    const type = attributeOf(element, "type")?.toLowerCase() ?? "";
    return (
      isPageWanted(rules) &&
      !secretTypes.has(type) &&
      selectors.some((selector) => matchesSelector(element, selector)) &&
      (action === "click" || matchesSelector(element, fields))
    );
  };

/** The element or its nearest ancestor that one of the selectors names. */
export const closestTracked = (
  target: EventTarget | null,
  selectors: readonly string[]
) => {
  const element = target instanceof Element ? target : null;
  return element && selectors.length > 0
    ? closestOf(element, selectors.join(","))
    : null;
};
export const readPageRules = (rules: ElementOptions["pageUrlExcludelist"]) =>
  rules?.flatMap((rule) => {
    if (!(rule instanceof Object) || rule instanceof RegExp) {
      return [rule];
    }
    try {
      return [projectPattern(rule.pattern)];
    } catch {
      console.warn(`Invalid regex pattern: ${rule.pattern}`);
      return [];
    }
  });
