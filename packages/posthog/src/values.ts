/** Data that callers pass to PostHog and that JSON can carry. */
export type Value =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | Error
  | Value[]
  | Properties;
export interface Properties {
  [key: string]: Value;
}

/** Read the number that a text starts with, such as 42 in "42px". */
export const leadingNumber = (text: string) =>
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- Number() rejects text after the digits.
  Number.parseFloat(text);

/** A value of any kind, before it is checked. */
export type Loose = Value | (() => void) | Node | Event;

const tag = (value: Loose) =>
  Object.prototype.toString.call(value).slice(8, -1);

export const isText = (value: Loose): value is string =>
  tag(value) === "String";
export const isNumber = (value: Value): value is number =>
  tag(value) === "Number" && !Number.isNaN(value);
export const isFlag = (value: Value): value is boolean =>
  value === true || value === false;
export const isError = (value: Loose): value is Error =>
  value instanceof Error || /Error$|^(?:DOM)?Exception$/u.test(tag(value));
/** A plain record. Lists, dates and errors do not qualify. */
export const isRecord = (value: Value): value is Properties =>
  tag(value) === "Object";
export const isMissing = (value: Loose): value is null | undefined =>
  value === null || value === undefined;

export const textOf = (value: Value) => (isText(value) ? value : undefined);
export const numberOf = (value: Value) => (isNumber(value) ? value : undefined);
export const recordOf = (value: Value): Properties =>
  isRecord(value) ? value : {};
export const listOf = (value: Value): Value[] =>
  Array.isArray(value) ? value : [];
export const textsOf = (value: Value) => listOf(value).filter(isText);
export const isBlank = (value: string) => value.trim() === "";
export const isEmpty = (value: Properties) => Object.keys(value).length === 0;

/** Copy records into one, and skip undefined values so that they do not erase earlier ones. */
export const merge = (...sources: (Properties | undefined)[]) => {
  const target: Properties = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value !== undefined) {
        target[key] = value;
      }
    }
  }
  return target;
};

/** Keep numbers and text that is not empty. */
export const presentOnly = (source: Properties) =>
  Object.fromEntries(
    Object.entries(source).filter(
      ([, value]) => isNumber(value) || (isText(value) && value !== "")
    )
  );

export const omit = (source: Properties, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(source).filter(([key]) => !keys.includes(key))
  );

const errorFields = (error: Error): Properties => {
  const fields: Properties = {
    ...Object.fromEntries(Object.entries(error)),
    message: error.message,
    name: error.name,
  };
  if (error.stack) {
    fields.stack = error.stack;
  }
  return fields;
};

const withoutCycles = (value: Value, ancestors: readonly Value[]): Value => {
  if (isError(value)) {
    return withoutCycles(errorFields(value), ancestors);
  }
  if (ancestors.includes(value)) {
    return "[Circular]";
  }
  const path = [...ancestors, value];
  if (Array.isArray(value)) {
    return value.map((item) => withoutCycles(item, path));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        withoutCycles(item, path),
      ])
    );
  }
  return value;
};

/** Serialize without failing on errors, big integers or circular references. */
export const stringify = (value: Value) => {
  const replace = (_key: string, item: Value) => {
    if (isError(item)) {
      return errorFields(item);
    }
    return tag(item) === "BigInt" ? String(item) : item;
  };
  try {
    return JSON.stringify(value, replace) ?? "null";
  } catch {
    return JSON.stringify(withoutCycles(value, []), replace) ?? "null";
  }
};

/** Parse external JSON. Invalid text becomes undefined. */
export const parseJson = (text: string | null | undefined): Value => {
  try {
    const parsed: Value = text ? JSON.parse(text) : undefined;
    return parsed;
  } catch {
    return undefined;
  }
};

export const sameValue = (first: Value, second: Value) =>
  first === second || stringify(first) === stringify(second);

/** Shorten every string in an event. Shared references are kept once, as PostHog does. */
export const truncateText = (
  value: Value,
  limit: number,
  seen = new Set<Value>()
): Value => {
  if (isText(value)) {
    return value.slice(0, limit);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return undefined;
    }
    seen.add(value);
    return value.map((item) => truncateText(item, limit, seen));
  }
  if (isRecord(value) || isError(value)) {
    if (seen.has(value)) {
      return undefined;
    }
    seen.add(value);
    const source = isError(value) ? errorFields(value) : value;
    return Object.fromEntries(
      Object.entries(source)
        .filter(([, item]) => !seen.has(item))
        .map(([key, item]) => [key, truncateText(item, limit, seen)])
    );
  }
  return value;
};

export const clamp = (value: number, lowest: number, highest: number) =>
  Math.min(Math.max(value, lowest), highest);

/** Decode JSON text and keep any other value as it is. */
export const decodePayload = (value: Value): Value => {
  if (!isText(value)) {
    return value;
  }
  const parsed = parseJson(value);
  return parsed === undefined ? value : parsed;
};
