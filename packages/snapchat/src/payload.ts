import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { maskContacts } from "./contact.js";

/** Write JSON. A record that appears twice is kept once, which also ends cycles. */
export const serialize = (value: Value) => {
  const seen = new Set<Value>();
  try {
    return JSON.stringify(value, (_key, item: Value) => {
      if (!isFields(item)) {
        return item;
      }
      if (seen.has(item)) {
        return;
      }
      seen.add(item);
      return item;
    });
  } catch {
    return "";
  }
};

const mask = (value: Value): Value => {
  if (isText(value)) {
    return maskContacts(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => mask(item));
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          maskContacts(key),
          mask(item),
        ])
      )
    : value;
};
/** Copy a payload as JSON data with every contact detail replaced by a hash. */
export const redact = (fields: Fields) =>
  fieldsOf(mask(parseFields(serialize(fields))));

/** Write a value as one parameter of an address. */
export const parameterText = (value: Value) => {
  if (Array.isArray(value)) {
    return value.join(",");
  }
  return isFields(value) ? serialize(value) : String(value);
};
export const queryText = (fields: Fields) =>
  Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map((pair) =>
      pair.map((part) => encodeURIComponent(parameterText(part))).join("=")
    )
    .join("&");

const limit = 1024;
/** Turn nested data into one record with dotted names. */
export const flatten = (fields: Fields) => {
  const result: Record<string, Value> = {};
  let count = 0;
  const visit = (value: Value, path: string) => {
    if (count >= limit) {
      return;
    }
    if (Array.isArray(value) || isFields(value)) {
      for (const [key, item] of Object.entries(value)) {
        visit(item, path ? `${path}.${key}` : key);
      }
    } else if (
      value === null ||
      isText(value) ||
      isNumber(value) ||
      isFlag(value)
    ) {
      result[path] = value;
      count += 1;
    }
  };
  visit(fields, "");
  return result;
};
