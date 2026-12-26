import {
  fieldsOf,
  isFields,
  isPresent,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Merge records member by member. Lists and other values are replaced. */
export const mergeInto = (target: Fields, source: Fields) => {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (isFields(current) && isFields(value)) {
      mergeInto(current, value);
    } else {
      target[key] = value;
    }
  }
  return target;
};

/** Find the record at a dotted path and create what is missing. */
export const recordAt = (target: Fields, path: string) => {
  let current = target;
  for (const key of path.split(".")) {
    const next = fieldsOf(current[key]);
    current[key] = next;
    current = next;
  }
  return current;
};
/** Read the value at a dotted path. */
export const valueAt = (source: Value, path: string) => {
  let current = source;
  for (const key of path.split(".")) {
    current = fieldsOf(current)[key];
  }
  return current;
};

export const cloneFields = (value: Fields): Fields =>
  parseFields(JSON.stringify(value)) ?? {};

export const sortKeys = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (!isFields(value)) {
    return value;
  }
  const keys = Object.keys(value).toSorted();
  return Object.fromEntries(keys.map((key) => [key, sortKeys(value[key])]));
};

/** Turn nested members into dotted names, which rules use to address them. */
export const flatten = (value: Value): Fields => {
  const flat: Fields = {};
  const visit = (current: Value, path: string) => {
    if (Array.isArray(current) || isFields(current)) {
      for (const [key, item] of Object.entries(current)) {
        visit(item, path ? `${path}.${key}` : key);
      }
    } else {
      flat[path] = current;
    }
  };
  visit(value, "");
  return flat;
};

export const isEmpty = (value: Fields) => Object.keys(value).length === 0;

/** Leave out overrides that carry no value. The service rejects empty ones. */
export const usableOverrides = (value: Fields): Fields => {
  const kept: Fields = {};
  for (const [key, item] of Object.entries(value)) {
    if (isFields(item)) {
      const nested = usableOverrides(item);
      if (!isEmpty(nested)) {
        kept[key] = nested;
      }
    } else if (
      isPresent(item) &&
      item !== "" &&
      !(Array.isArray(item) && item.length === 0)
    ) {
      kept[key] = item;
    }
  }
  return kept;
};

export const groupBy = <Item>(
  items: readonly Item[],
  keyOf: (item: Item) => string
) => {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
};

/** The 32-bit FNV-1a hash of the UTF-8 text, as eight hexadecimal digits. */
export const fnvHex = (value: string) => {
  let hash = 0x81_1c_9d_c5;
  for (const byte of new TextEncoder().encode(value)) {
    // oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
    hash = Math.imul(hash ^ byte, 0x01_00_01_93);
  }
  // oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
  return (hash >>> 0).toString(16).padStart(8, "0");
};

/** Collect a query. A name that occurs more than once gives its last value. */
export const lastParameter = (search: string, name: string) =>
  new URLSearchParams(search.trim()).getAll(name).at(-1);

export const toError = (error: Error | string | null | undefined) =>
  error instanceof Error ? error : new Error(String(error));
/** Say what was being done when the error occurred. */
export const explain = (error: Error, context: string) => {
  try {
    error.message = `${context}\nCaused by: ${error.message}`;
  } catch {
    // Some browser errors have a message that cannot change.
  }
  return error;
};
