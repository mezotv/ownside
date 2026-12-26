import {
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";

export const minute = 60_000;
export const sessionLength = 30 * minute;
/** Heap keeps its cookies for a little over 13 months. */
export const cookieLifetime = 34_077_600_000;
export const longestName = 255;
export const longestValue = 1024;
const longestKey = 512;

const encoder = new TextEncoder();
export const byteLength = (text: string) => encoder.encode(text).length;

/** Shorten text to a number of UTF-16 units without splitting a character. */
export const shorten = (text: string, limit: number) => {
  let result = "";
  for (const character of text) {
    if (result.length + character.length > limit) {
      break;
    }
    result += character;
  }
  return result;
};

const isBlank = (value: Value) => !isPresent(value) || value === "";
const isScalar = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value);
const join = (values: readonly Value[]) => {
  let result = "";
  let isFirst = true;
  for (const value of values.filter((item) => !isBlank(item))) {
    const next = isFirst ? String(value) : `||${String(value)}`;
    if (result.length + next.length > longestValue) {
      break;
    }
    result += next;
    isFirst = false;
  }
  return result;
};

const cleanValue = (key: string, value: Value, logger: Logger): Value => {
  if (byteLength(key) > longestKey) {
    logger.warn(`Property ${key} was omitted because its name is too long`);
    return undefined;
  }
  if (isBlank(value)) {
    logger.warn(`Property ${key} was omitted because it is blank`);
    return undefined;
  }
  if (Array.isArray(value) && value.every(isScalar)) {
    return join(value);
  }
  if (!isScalar(value)) {
    logger.warn(`Property ${key} was omitted because Heap has no such type`);
    return undefined;
  }
  return isText(value) && byteLength(value) > longestValue
    ? shorten(value, longestValue)
    : value;
};
/** Keep the properties that Heap accepts and shorten long values. */
export const cleanProperties = (properties: Fields, logger: Logger): Fields =>
  Object.fromEntries(
    Object.entries(properties)
      .map(([key, value]): [string, Value] => [
        key,
        cleanValue(key, value, logger),
      ])
      .filter(([, value]) => value !== undefined)
  );

/** Copy data as JSON does. An object that appears twice is kept once. */
export const cloneData = (value: Value): Value => {
  const seen = new WeakSet<object>();
  return parseValue(
    JSON.stringify(value, (_key, member: Value) => {
      if (isFields(member) || Array.isArray(member)) {
        if (seen.has(member)) {
          return;
        }
        seen.add(member);
      }
      return member;
    })
  );
};

/** A random whole number below 2^53, as decimal text. */
export const newId = () => {
  const [low = 0, high = 0] = crypto.getRandomValues(new Uint32Array(2));
  return String(low + 2 ** 32 * (high % 2 ** 21));
};
export const isId = (value: Value) => /^\d+$/u.test(String(value));

const placeholders = new Set([
  "undefined",
  "anonymous",
  "true",
  "false",
  "not_authenticated",
  "NaN",
  "NA",
  "Na",
  "unique_identifier",
  "0",
  "",
  '""',
  "[object Object]",
  "{{ customer.email }}",
  "{{ email }}",
  "hashed_user_id",
]);
/** Refuse text that a broken template or an anonymous visitor produces. */
export const isIdentity = (value: Value): value is string | number =>
  ((isText(value) && value !== "") ||
    (isNumber(value) && Number.isFinite(value) && value !== 0)) &&
  !placeholders.has(String(value)) &&
  !/^(?:email|none|unknown|guest|null)$/iu.test(String(value));
export const lowerEmail = (identity: string) =>
  /^.+@.+\..+$/u.test(identity) ? identity.toLowerCase() : identity;
