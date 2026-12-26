import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

export type LayerCallback = (...values: never[]) => void;
/** Anything that a page may keep in its data layer. */
export type LayerValue =
  | Element
  | LayerCallback
  | LayerRecord
  | RegExp
  | Value
  | readonly LayerValue[];
export interface LayerRecord {
  [name: string]: LayerValue;
}

/** Values that Google's tags accept. They have no use for elements. */
export type GoogleValue =
  | GoogleParameters
  | LayerCallback
  | RegExp
  | Value
  | readonly GoogleValue[];
export interface GoogleParameters {
  [name: string]: GoogleValue;
}

export const isRecord = (value: LayerValue): value is LayerRecord =>
  Object.prototype.toString.call(value) === "[object Object]";
export const isList = (value: LayerValue): value is readonly LayerValue[] =>
  Array.isArray(value);
export const isElement = (value: LayerValue): value is Element =>
  value instanceof Element;
export const isString = (value: LayerValue): value is string =>
  Object.prototype.toString.call(value) === "[object String]";
export const isNumber = (value: LayerValue): value is number =>
  Object.prototype.toString.call(value) === "[object Number]";

export const recordOf = (value: LayerValue): LayerRecord =>
  isRecord(value) ? value : {};
export const listOf = (value: LayerValue): readonly LayerValue[] =>
  isList(value) ? value : [];

/** The text of any value, in the way that scripts write it. */
export const textOf = (value: LayerValue): string => `${String(value)}`;
/** The text of a value, or nothing where no value is given. */
export const givenText = (value: LayerValue): string =>
  value === null || value === undefined ? "" : textOf(value);
export const isTrue = (value: LayerValue) => value === true || value === "true";

/** Copy a value for Google's tags. Elements are left out. */
export const googleValue = (value: LayerValue): GoogleValue => {
  if (isElement(value)) {
    return undefined;
  }
  if (isList(value)) {
    return value.map((item) => googleValue(item));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, googleValue(item)])
    );
  }
  return value;
};
export const googleParameters = (value: LayerRecord): GoogleParameters =>
  Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, googleValue(item)])
  );

/** Read what a list of hooks has for a name, and not what every object has. */
export const ownOf = <Item>(
  items: Record<string, Item | undefined>,
  name: string
) => (Object.hasOwn(items, name) ? items[name] : undefined);

/** Read a member of any value, such as the length of a list. */
export const memberOf = (
  owner: NonNullable<LayerValue>,
  key: string
): LayerValue => {
  // SAFETY: Every value but null and undefined can be read by key.
  const record = owner as LayerRecord;
  return record[key];
};

/** Call a function of the page. Its mistakes must not stop the container. */
export const callSafely = (value: LayerValue, ...given: LayerValue[]) => {
  if (isCallable(value)) {
    try {
      // SAFETY: The page passes its own function and knows what it receives.
      (value as (...values: LayerValue[]) => void)(...given);
    } catch {
      // The page has to deal with its own errors.
    }
  }
};
