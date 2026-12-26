import { isDate, isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Copy every defined member of each source, as Mixpanel merges its properties. */
export const merge = (...sources: Fields[]): Fields => {
  const result: Fields = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined) {
        result[key] = value;
      }
    }
  }
  return result;
};

/** Keep only the members with visible text. */
export const present = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => isText(value) && value !== "")
  );

export const isEmpty = (fields: Fields) => Object.keys(fields).length === 0;

const pad = (value: number) => String(value).padStart(2, "0");
const seconds = (date: Date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;

/** The number at the start of a text, or NaN. */
export const leadingNumber = (text: string) =>
  Number(
    /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iu.exec(text)?.[0] ?? Number.NaN
  );

/** Write the dates of a profile update in the format that Mixpanel reads. Lists keep theirs. */
export const encodeDates = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      if (isDate(value)) {
        return [key, seconds(value)];
      }
      return [key, isFields(value) ? encodeDates(value) : value];
    })
  );

/** Shorten every text. A date in an event has no readable members, so it becomes an empty record. */
export const truncate = <Item extends Value>(
  value: Item,
  length: number
): Item => {
  const shorten = (item: Value): Value => {
    if (isText(item)) {
      return item.slice(0, length);
    }
    if (Array.isArray(item)) {
      return item.map(shorten);
    }
    if (isDate(item)) {
      return {};
    }
    return isFields(item)
      ? Object.fromEntries(
          Object.entries(item).map(([key, member]) => [key, shorten(member)])
        )
      : item;
  };
  // SAFETY: Shortening keeps the shape of the value.
  return shorten(value) as Item;
};

/** Base64 of the UTF-8 text. Line endings are unified first. */
export const encodeBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text.replaceAll(/\r\n?/gu, "\n"));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
};

/** Encode a query like Mixpanel does, with percent signs instead of plus signs. */
export const encodeQuery = (params: Fields) =>
  Object.entries(params)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`
    )
    .join("&");

const part = () => Math.random().toString(36).slice(2, 10);
/** A short random ID in base 36. */
export const shortId = (length = 16) => (part() + part()).slice(0, length);
