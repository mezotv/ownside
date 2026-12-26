import { isCallable } from "@ownside/core/callable";
import {
  fieldsOf,
  isDate,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export type GtagCallback = (...values: never[]) => void;
export type GtagValue =
  | Value
  | RegExp
  | GtagCallback
  | readonly GtagValue[]
  | GtagParameters;
export interface GtagParameters {
  [name: string]: GtagValue;
}

const isPattern = (value: GtagValue): value is RegExp =>
  Object.prototype.toString.call(value) === "[object RegExp]";
const isRecord = (value: GtagValue): value is GtagParameters =>
  Object.prototype.toString.call(value) === "[object Object]";

const patternKey = "$pattern";

/** Patterns are kept as plain data, so that settings can be copied and compared. */
export const patternOf = (value: Value) => {
  const source = isFields(value) ? value[patternKey] : undefined;
  return isFields(value) && isText(source)
    ? new RegExp(source, isText(value.flags) ? value.flags : "")
    : undefined;
};

/** Copy page input. Functions have no text form. */
export const plainValue = (value: GtagValue): Value => {
  if (isCallable(value)) {
    return undefined;
  }
  if (isPattern(value)) {
    return Object.fromEntries([
      [patternKey, value.source],
      ["flags", value.flags],
    ]);
  }
  if (Array.isArray(value)) {
    return value.map((item: GtagValue) => plainValue(item));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, plainValue(item)])
    );
  }
  // SAFETY: Functions, patterns, lists and records have been handled above.
  return value as Value;
};

/** Copy a record of page input. Anything else counts as an empty record. */
export const plainFields = (value: GtagValue): Fields =>
  fieldsOf(plainValue(value));

/** The text that a hit carries for a value. Null is sent as an empty value. */
export const textOfValue = (value: Value): string => {
  if (!isPresent(value)) {
    return "";
  }
  if (isText(value) || isNumber(value) || isFlag(value)) {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => textOfValue(item)).join(",");
  }
  return isDate(value) ? String(value) : "[object Object]";
};

export const listOfValues = (value: Value) =>
  Array.isArray(value) ? value : [value].filter((item) => isPresent(item));

export const isTrue = (value: Value) => value === true || value === "true";
/** Whether text is an address, or a path of this site, that a browser requests over HTTP. */
export const isWebAddress = (text: string) =>
  URL.canParse(text, location.href) &&
  /^https?:$/u.test(new URL(text, location.href).protocol);
/** Whether a setting has a usable value. */
export const isGiven = (value: Value) =>
  isPresent(value) && value !== "" && value !== false && !isFields(value);
