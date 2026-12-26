import type { Condition } from "./container.js";
import { constantOf } from "./container.js";
import { resolveSettings } from "./parameters.js";
import type { ReadVariable } from "./parameters.js";
import { isElement, isTrue, textOf } from "./values.js";
import type { LayerValue } from "./values.js";

const ports = new Map([
  ["http:", "80"],
  ["https:", "443"],
]);
const comparable = (text: string) => {
  if (!URL.canParse(text, document.baseURI)) {
    return text;
  }
  const { hostname, pathname, port, protocol } = new URL(
    text,
    document.baseURI
  );
  const usual = ports.get(protocol) ?? "";
  // Both usual ports stand for the same page.
  const secure = (port || usual) === usual && ports.has(protocol);
  return [
    secure ? "" : `${protocol}${port}`,
    hostname.replace(/^www\./u, ""),
    pathname.toLowerCase().replace(/\/$/u, ""),
  ].join("|");
};

export const matchesPattern = (
  text: string,
  pattern: string,
  ignoreCase = false
) => {
  // Containers hold patterns that only the older syntax allows, such as "\-".
  const expression = new RegExp(pattern, ignoreCase ? "i" : "");
  return expression.test(text);
};
const matchesSelector = (value: LayerValue, selector: string) => {
  try {
    return isElement(value) && value.matches(selector);
  } catch {
    return false;
  }
};

type Compare = (
  left: LayerValue,
  right: LayerValue,
  ignoreCase: boolean
) => boolean;
const comparisons = new Map<string, Compare>([
  ["CONTAINS", (left, right) => textOf(left).includes(textOf(right))],
  ["CSS_SELECTOR", (left, right) => matchesSelector(left, textOf(right))],
  ["ENDS_WITH", (left, right) => textOf(left).endsWith(textOf(right))],
  ["EQUALS", (left, right) => textOf(left) === textOf(right)],
  ["GREATER", (left, right) => Number(left) > Number(right)],
  ["GREATER_OR_EQUALS", (left, right) => Number(left) >= Number(right)],
  ["LESS", (left, right) => Number(left) < Number(right)],
  ["LESS_OR_EQUALS", (left, right) => Number(left) <= Number(right)],
  [
    "MATCH_REGEX",
    (left, right, ignoreCase) =>
      matchesPattern(textOf(left), textOf(right), ignoreCase),
  ],
  ["STARTS_WITH", (left, right) => textOf(left).startsWith(textOf(right))],
  [
    "URL_MATCHES",
    (left, right) => comparable(textOf(left)) === comparable(textOf(right)),
  ],
]);

const matches = (
  { parameter, type }: Condition,
  read: ReadVariable
): boolean => {
  const {
    arg0: left,
    arg1: right,
    ignore_case: ignoreCase,
    negate,
  } = resolveSettings(parameter, read);
  const compare = comparisons.get(constantOf(type));
  let result = false;
  try {
    result = compare?.(left, right, isTrue(ignoreCase)) ?? false;
  } catch {
    // A pattern that cannot be read matches nothing.
  }
  return result !== isTrue(negate);
};

export const matchesAll = (
  conditions: readonly Condition[] | undefined,
  read: ReadVariable
) => (conditions ?? []).every((condition) => matches(condition, read));
