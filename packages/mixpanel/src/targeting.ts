import { isFields, isPresent, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isEmpty, leadingNumber } from "./encoding.js";
import { datetimeCompare, semverCompare } from "./versions.js";

/** Property filters use the public JsonLogic format (https://jsonlogic.com). */
const truthy = (value: Value) =>
  Array.isArray(value) ? value.length > 0 : Boolean(value);
const float = (value: Value) => leadingNumber(String(value));

const primitive = (
  value: Value
): string | number | boolean | null | undefined =>
  Array.isArray(value) || isFields(value) || value instanceof Date
    ? String(value)
    : value;
/** The loose equality of JavaScript, which JsonLogic defines for "==". */
const looselyEqual = (left: Value, right: Value) => {
  if (!isPresent(left) || !isPresent(right)) {
    return !isPresent(left) && !isPresent(right);
  }
  const first = primitive(left);
  const second = primitive(right);
  return isText(first) && isText(second)
    ? first === second
    : Number(first) === Number(second);
};
const comparable = (left: Value, right: Value) => {
  const first = primitive(left);
  const second = primitive(right);
  return isText(first) && isText(second)
    ? ([first, second] as const)
    : ([
        first === undefined ? Number.NaN : Number(first),
        second === undefined ? Number.NaN : Number(second),
      ] as const);
};
const less = (left: Value, right: Value) => {
  const [first, second] = comparable(left, right);
  return first < second;
};
const lessOrEqual = (left: Value, right: Value) => {
  const [first, second] = comparable(left, right);
  return first <= second;
};
const chain = (
  test: (left: Value, right: Value) => boolean,
  values: Value[]
) => {
  const [first, second, third] = values;
  return test(first, second) && (third === undefined || test(second, third));
};
const numeric = (values: Value[]) =>
  values.map((value) => Number(primitive(value)));

const member = (data: Value, key: string): Value => {
  if (Array.isArray(data)) {
    return key === "length" ? data.length : data[Number(key)];
  }
  if (isText(data)) {
    return key === "length" ? data.length : data[Number(key)];
  }
  return isFields(data) ? data[key] : undefined;
};
const lookUp = (data: Value, path: Value, fallback: Value = null): Value => {
  if (!isPresent(path) || path === "") {
    return data;
  }
  let current = data;
  for (const key of String(path).split(".")) {
    current = isPresent(current) ? member(current, key) : undefined;
    if (current === undefined) {
      return fallback;
    }
  }
  return current;
};
const missing = (data: Value, values: Value[]) => {
  const [first] = values;
  return (Array.isArray(first) ? first : values).filter((key) => {
    const value = lookUp(data, key);
    return value === null || value === "";
  });
};
const substring = ([source, start, length]: Value[]) => {
  const text = String(source);
  const from = Number(start);
  const offset = from < 0 ? Math.max(0, text.length + from) : from;
  if (length === undefined) {
    return text.slice(offset);
  }
  const size = Number(length);
  return size < 0
    ? text.slice(offset).slice(0, size)
    : text.slice(offset, offset + size);
};
const contains = (item: Value, container: Value) => {
  if (Array.isArray(container)) {
    return container.includes(item);
  }
  return isText(container) && container.includes(String(item));
};

type Operator = (values: Value[], data: Value) => Value;
const operators = new Map<string, Operator>([
  ["!", ([value]) => !truthy(value)],
  ["!!", ([value]) => truthy(value)],
  ["!=", ([left, right]) => !looselyEqual(left, right)],
  ["!==", ([left, right]) => left !== right],
  [
    "%",
    (values) => {
      const [left = Number.NaN, right = Number.NaN] = numeric(values);
      return left % right;
    },
  ],
  [
    "*",
    (values) => values.reduce((total, value) => float(total) * float(value)),
  ],
  [
    "+",
    (values) =>
      values.reduce<number>((total, value) => total + float(value), 0),
  ],
  [
    "-",
    (values) => {
      const [left = Number.NaN, right] = numeric(values);
      return right === undefined ? -left : left - right;
    },
  ],
  [
    "/",
    (values) => {
      const [left = Number.NaN, right = Number.NaN] = numeric(values);
      return left / right;
    },
  ],
  ["<", (values) => chain(less, values)],
  ["<=", (values) => chain(lessOrEqual, values)],
  ["==", ([left, right]) => looselyEqual(left, right)],
  ["===", ([left, right]) => left === right],
  [">", ([left, right]) => less(right, left)],
  [">=", ([left, right]) => lessOrEqual(right, left)],
  ["cat", (values) => values.map((value) => value ?? "").join("")],
  ["datetime_compare", datetimeCompare],
  ["in", ([item, container]) => contains(item, container)],
  ["log", ([value]) => value],
  ["max", (values) => Math.max(...numeric(values))],
  ["merge", (values) => values.flat()],
  ["min", (values) => Math.min(...numeric(values))],
  ["missing", (values, data) => missing(data, values)],
  [
    "missing_some",
    ([needed, keys], data) => {
      const list = listOf(keys);
      const absent = missing(data, [list]);
      return list.length - absent.length >= Number(needed) ? [] : absent;
    },
  ],
  ["semver_compare", semverCompare],
  ["substr", substring],
  ["var", ([path, fallback], data) => lookUp(data, path, fallback)],
]);

type Evaluate = (rule: Value, data: Value) => Value;
type Block = (parts: Value[], data: Value, evaluate: Evaluate) => Value;
const itemsOf = ([source]: Value[], data: Value, evaluate: Evaluate) => {
  const items = evaluate(source, data);
  return Array.isArray(items) ? items : undefined;
};
/** These operators evaluate their parts themselves, once per item or only when needed. */
const blocks = new Map<string, Block>([
  [
    "all",
    (parts, data, evaluate) => {
      const items = itemsOf(parts, data, evaluate) ?? [];
      return (
        items.length > 0 &&
        items.every((item) => truthy(evaluate(parts[1], item)))
      );
    },
  ],
  [
    "and",
    (parts, data, evaluate) => {
      let result: Value;
      for (const part of parts) {
        result = evaluate(part, data);
        if (!truthy(result)) {
          break;
        }
      }
      return result;
    },
  ],
  [
    "filter",
    (parts, data, evaluate) =>
      (itemsOf(parts, data, evaluate) ?? []).filter((item) =>
        truthy(evaluate(parts[1], item))
      ),
  ],
  [
    "if",
    (parts, data, evaluate) => {
      for (let index = 0; index + 1 < parts.length; index += 2) {
        if (truthy(evaluate(parts[index], data))) {
          return evaluate(parts[index + 1], data);
        }
      }
      return parts.length % 2 ? evaluate(parts.at(-1), data) : null;
    },
  ],
  [
    "map",
    (parts, data, evaluate) =>
      (itemsOf(parts, data, evaluate) ?? []).map((item) =>
        evaluate(parts[1], item)
      ),
  ],
  [
    "none",
    (parts, data, evaluate) =>
      !(itemsOf(parts, data, evaluate) ?? []).some((item) =>
        truthy(evaluate(parts[1], item))
      ),
  ],
  [
    "or",
    (parts, data, evaluate) => {
      let result: Value;
      for (const part of parts) {
        result = evaluate(part, data);
        if (truthy(result)) {
          break;
        }
      }
      return result;
    },
  ],
  [
    "reduce",
    (parts, data, evaluate) => {
      const initial = parts[2] === undefined ? null : evaluate(parts[2], data);
      let accumulator = initial;
      for (const current of itemsOf(parts, data, evaluate) ?? []) {
        accumulator = evaluate(parts[1], { accumulator, current });
      }
      return accumulator;
    },
  ],
  [
    "some",
    (parts, data, evaluate) =>
      (itemsOf(parts, data, evaluate) ?? []).some((item) =>
        truthy(evaluate(parts[1], item))
      ),
  ],
]);

/** Evaluate a JsonLogic rule. An unknown operator throws. */
export const evaluate: Evaluate = (rule, data) => {
  if (Array.isArray(rule)) {
    return rule.map((item) => evaluate(item, data));
  }
  if (!isFields(rule)) {
    return rule;
  }
  const [entry, ...others] = Object.entries(rule);
  if (!entry || others.length > 0) {
    return rule;
  }
  const [name, value] = entry;
  const parts = Array.isArray(value) ? value : [value];
  const block = blocks.get(name === "?:" ? "if" : name);
  if (block) {
    return block(parts, data, evaluate);
  }
  const operator = operators.get(name);
  if (!operator) {
    throw new Error(`Unrecognized operation ${name}`);
  }
  return operator(
    parts.map((part) => evaluate(part, data)),
    data
  );
};

export interface EventCriteria {
  event_name: string;
  property_filters?: Value;
}
export interface CriteriaResult {
  error?: string;
  matches: Value;
}
/** Decide whether an event has the name and properties that a rule asks for. */
export const eventMatchesCriteria = (
  event: string,
  properties: Fields,
  { event_name: name, property_filters: filters }: EventCriteria
): CriteriaResult => {
  if (event !== name) {
    return { matches: false };
  }
  if (!isFields(filters) || isEmpty(filters)) {
    return { matches: true };
  }
  try {
    return { matches: evaluate(filters, properties) };
  } catch (error) {
    return { error: String(error), matches: false };
  }
};
