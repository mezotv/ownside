import { fieldsOf, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Compare = (left: Value, right: Value, margin: number) => boolean;
type Method =
  | "contains"
  | "differs"
  | "equals"
  | "exists"
  | "greaterEquals"
  | "greaterThan"
  | "lacks"
  | "lowerEquals"
  | "lowerThan"
  | "regexp";
const aliases = new Map<string, Method>(
  Object.entries({
    "<": "lowerThan",
    "<=": "lowerEquals",
    "=": "equals",
    ">": "greaterThan",
    ">=": "greaterEquals",
    above: "greaterThan",
    below: "lowerThan",
    contains: "contains",
    eq: "equals",
    equals: "equals",
    exists: "exists",
    ge: "greaterEquals",
    gt: "greaterThan",
    gte: "greaterEquals",
    le: "lowerEquals",
    lt: "lowerThan",
    lte: "lowerEquals",
    not: "differs",
    not_contains: "lacks",
    not_equals: "differs",
    pair_bigger: "greaterThan",
    pair_contains: "contains",
    pair_eq_bigger: "greaterEquals",
    pair_eq_smaller: "lowerEquals",
    pair_equals: "equals",
    pair_exists: "exists",
    pair_not_equals: "differs",
    pair_regexp: "regexp",
    pair_smaller: "lowerThan",
    regexp: "regexp",
  } as const)
);
/** Rules read the leading number of a text, such as 12 from "12 items". */
const leading = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/iu;
export const number = (value: Value) =>
  Number(leading.exec(String(value))?.[0] ?? Number.NaN);
/** Rules compare 5 with "5" as equal, but nothing equals a missing value. */
const loosely = (value: Value) =>
  value === null || value === undefined ? undefined : String(value);
const contains: Compare = (left, right) =>
  left !== null && left !== undefined && String(left).includes(String(right));
const compare: Record<Method, Compare> = {
  contains,
  differs: (left, right) => loosely(left) !== loosely(right),
  equals: (left, right, margin) =>
    margin
      ? Math.abs(number(left) - number(right)) < margin
      : loosely(left) === loosely(right),
  exists: Boolean,
  greaterEquals: (left, right, margin) =>
    number(left) >= number(right) + margin,
  greaterThan: (left, right, margin) => number(left) > number(right) + margin,
  lacks: (left, right, margin) => !contains(left, right, margin),
  lowerEquals: (left, right, margin) => number(left) <= number(right) + margin,
  lowerThan: (left, right, margin) => number(left) < number(right) + margin,
  regexp: (left, right) =>
    // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
    new RegExp(String(right)).test(String(left)),
};

export const lower = (value: Value) =>
  value === null || value === undefined ? "" : String(value).toLowerCase();

/** Compare two values with a method from a targeting rule. */
export const matches = (
  method: Value,
  left: Value,
  right: Value,
  margin = 0
) => {
  const name = aliases.get(lower(method));
  try {
    return name ? compare[name](left, right, margin) : false;
  } catch {
    // A rule can hold an expression that is not valid.
    return false;
  }
};
const members = (value: Value) => (Array.isArray(value) ? value : [value]);

/** Whether one wanted value matches any member of a list, or no member for negations. */
export const listMatches = (method: Value, list: Value, wanted: Value) => {
  const negative = method === "not_equals" || method === "not_contains";
  for (const item of members(list)) {
    if (item !== undefined) {
      const found = matches(method, isText(item) ? lower(item) : item, wanted);
      if (found !== negative) {
        return found;
      }
    }
  }
  return negative;
};

/** Compare a category path with the path that a rule names. */
export const pathMatches = (method: Value, list: Value, wanted: string[]) => {
  const positive = method === "equals" || method === "contains";
  const exact = method === "equals" || method === "not_equals";
  const given = members(list);
  const length = exact ? Math.max(given.length, wanted.length) : wanted.length;
  for (let index = 0; index < length; index += 1) {
    const item = wanted[index];
    if (item !== undefined) {
      const found = listMatches(method, given, item);
      if (found !== positive) {
        return found;
      }
    }
  }
  return positive;
};

const listedMatches = (condition: Fields, given: Value) => {
  const values = listOf(condition.values);
  const all = lower(condition.relation) === "and";
  const items = members(given);
  if (all && items.length !== values.length) {
    return false;
  }
  for (const item of items) {
    if (listMatches(condition.method, values, lower(item)) !== all) {
      return !all;
    }
  }
  return all;
};

/** Match product details against the filter of a product page rule. */
export const productMatches = (product: Fields, rule: Fields) => {
  const { conditions, negation, relation } = rule;
  if (!Array.isArray(conditions) || relation === undefined) {
    return false;
  }
  const details = Object.fromEntries(
    Object.entries(product).map(([name, value]) => [name.toLowerCase(), value])
  );
  const all = lower(relation) === "and";
  const evaluate = () => {
    for (const item of conditions) {
      const condition = fieldsOf(item);
      const given = details[String(condition.field)];
      if (
        condition.method === undefined ||
        !Array.isArray(condition.values) ||
        !given
      ) {
        return false;
      }
      const found =
        condition.multi === undefined
          ? matches(condition.method, lower(given), lower(condition.values[0]))
          : listedMatches(condition, given);
      if (found !== all) {
        return found;
      }
    }
    return all;
  };
  return negation !== undefined && evaluate() === !negation;
};
