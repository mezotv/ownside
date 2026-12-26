import {
  copy,
  fieldsOf,
  isCallable,
  isFields,
  isPresent,
  isText,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

export type { Fields, Value } from "@ownside/analytics-js/values";
export {
  copy,
  fieldsOf,
  isCallable,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
  textOf,
} from "@ownside/analytics-js/values";

const membersOf = (value: Value): Fields =>
  Array.isArray(value) ? Object.fromEntries(value.entries()) : fieldsOf(value);

const isObject = (value: Value) =>
  Array.isArray(value) || value instanceof Date || isFields(value);
const mergeValues = (left: Value, right: Value): Value => {
  if (isFields(left) && isFields(right)) {
    const merged = { ...left };
    for (const [key, value] of Object.entries(right)) {
      merged[key] = Object.hasOwn(left, key)
        ? mergeValues(left[key], value)
        : value;
    }
    return merged;
  }
  if (!Array.isArray(left) || !Array.isArray(right)) {
    return copy(right);
  }
  const list = copy(left);
  for (const [index, item] of right.entries()) {
    // The vendor turns a list inside two merged lists into a record.
    list[index] = isObject(item)
      ? mergeValues(membersOf(list[index]), membersOf(item))
      : item;
  }
  return list;
};
/** Merge records deeply and lists by position. The second record wins. */
export const merge = (left: Fields, right: Fields): Fields =>
  fieldsOf(mergeValues(left, right));

export const hasFields = (value: Value): value is Fields =>
  isFields(value) && Object.keys(value).length > 0;

/** Leave out members without a value, at every level of records. */
export const withoutEmpty = (value: Fields): Fields =>
  Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => isPresent(item))
      .map(([key, item]) => [key, isFields(item) ? withoutEmpty(item) : item])
  );

const circular = "[Circular Reference]";
const isBigInt = (value: Value) =>
  Object.prototype.toString.call(value) === "[object BigInt]";
/** Copy caller data and replace what JSON cannot carry. */
export const sanitize = <Item extends Value>(
  value: Item,
  parents: readonly Value[] = []
): Item => {
  const clean = (item: Value): Value => {
    if (isBigInt(item)) {
      return "[BigInt]";
    }
    if (!isObject(item) || item instanceof Date) {
      return item;
    }
    if (item === value || parents.includes(item)) {
      return circular;
    }
    return sanitize(item, [...parents, value]);
  };
  if (Array.isArray(value)) {
    // SAFETY: Unsupported members become text. The list itself stays a list.
    return value.map((item) => clean(item)) as Item;
  }
  if (isFields(value)) {
    const entries = Object.entries(value).map(([key, item]) => [
      key,
      clean(item),
    ]);
    // SAFETY: Unsupported members become text. The keys stay the same.
    return Object.fromEntries(entries) as Item;
  }
  // SAFETY: Only an unsupported number type becomes text.
  return clean(value) as Item;
};

/** Events leave out members without a value. */
export const serializeEvent = (value: Value) =>
  JSON.stringify(value, (_key, item: Value) => item ?? undefined);

/** Identifiers are text. Other values become their JSON. */
export const toId = (value: Value): string | null | undefined => {
  if (!isPresent(value) || isText(value)) {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
};

export type Callback = (event: Fields) => void;
export type Argument = Value | Callback;
export const callbackOf = (value: Argument) =>
  isCallable(value) ? value : undefined;
export const dataOf = (value: Argument) =>
  isCallable(value) ? undefined : value;
