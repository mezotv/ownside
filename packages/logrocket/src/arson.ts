import { isMethod, isNumeric, isPlain, isPrimitive, tagOf } from "./items.js";
import type { Item } from "./items.js";

// Negative positions stand for values that JSON cannot express.
const absent = -1;
const hole = -2;
const notNumber = -3;
const infinite = -4;
const negativeInfinite = -5;

const special = (value: Item) => {
  if (value === undefined) {
    return absent;
  }
  if (!isNumeric(value)) {
    return;
  }
  if (Number.isNaN(value)) {
    return notNumber;
  }
  if (!Number.isFinite(value)) {
    return value < 0 ? negativeInfinite : infinite;
  }
};

/** Split a built-in object into its type name and the values that rebuild it. */
const take = (value: Item): [string, Item[]] | undefined => {
  const tag = tagOf(value);
  if (tag === "Date" && value instanceof Date) {
    return ["Date", [value.toJSON()]];
  }
  if (tag === "RegExp" && value instanceof RegExp) {
    const flags = [
      value.ignoreCase ? "i" : "",
      value.multiline ? "m" : "",
      value.global ? "g" : "",
    ].join("");
    return ["RegExp", flags ? [value.source, flags] : [value.source]];
  }
  if (tag === "Set" && value instanceof Set) {
    return ["Set", [...value]];
  }
  if (tag === "Map" && value instanceof Map) {
    return ["Map", [...value]];
  }
};

/**
 * Serialize a value as a flat table. Repeated and circular references become positions
 * in the table, so any object graph can be sent.
 */
export const arson = (root: Item) => {
  const table: Item[] = [];
  const positions = new Map<Item, number>();
  const place = (value: Item) => {
    const code = special(value);
    if (code !== undefined) {
      return code;
    }
    const known = positions.get(value);
    if (known !== undefined) {
      return known;
    }
    positions.set(value, table.length);
    return table.push(value) - 1;
  };
  const describe = (value: Item): Item => {
    if (isPrimitive(value) || isMethod(value)) {
      return value;
    }
    if (Array.isArray(value)) {
      const row = Array.from<number>({ length: value.length }).fill(hole);
      for (const key of Object.keys(value)) {
        const index = Number(key);
        if (index in row) {
          row[index] = place(value[index]);
        }
      }
      return row;
    }
    if (isPlain(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, place(item)])
      );
    }
    const parts = take(value);
    return parts
      ? [parts[0], ...parts[1].map(place)]
      : `[object ${tagOf(value)}]`;
  };
  const first = place(root);
  if (first < 0) {
    return JSON.stringify(first);
  }
  const rows: Item[] = [];
  // Describing a row can append further rows, which the iterator picks up.
  for (const value of table) {
    rows.push(describe(value));
  }
  return JSON.stringify(rows);
};
