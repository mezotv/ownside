import type { Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";

type Filter = (value: Value, ...args: Value[]) => Value;

/** How a value appears in the text. A missing one leaves nothing. */
export const show = (value: Value) => (isPresent(value) ? String(value) : "");

const marks = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ["\\", "&#92;"],
  ["`", "&#96;"],
]);
export const escapeHtml = (text: string) =>
  text.replaceAll(/["&'<>\\`]/gu, (mark) => marks.get(mark) ?? mark);

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
const itemsOf = (value: Value) => (isText(value) ? [...value] : listOf(value));
const lengthOf = (value: Value) =>
  isFields(value) ? Object.keys(value).length : itemsOf(value).length;
const number = (value: Value, fallback: Value) => {
  const result = isPresent(value) && value !== "" ? Number(value) : Number.NaN;
  return Number.isNaN(result) ? (fallback ?? 0) : result;
};

const round: Filter = (value, digits, method) => {
  const factor = 10 ** Number(digits ?? 0);
  const scaled = Number(value) * factor;
  if (method === "ceil") {
    return Math.ceil(scaled) / factor;
  }
  return (
    (method === "floor" ? Math.floor(scaled) : Math.round(scaled)) / factor
  );
};
const truncate: Filter = (value, limit, isCut, end) => {
  const text = show(value);
  const length = Number(limit ?? 255);
  if (text.length <= length) {
    return text;
  }
  const part = text.slice(0, length);
  const space = part.lastIndexOf(" ");
  const kept = isCut || space === -1 ? part : part.slice(0, space);
  return `${kept}${show(end ?? "...")}`;
};

const filters = {
  abs: (value) => Math.abs(Number(value)),
  capitalize: (value) => capitalize(show(value)),
  default: (value, fallback) =>
    isPresent(value) && value !== "" ? value : fallback,
  e: (value) => escapeHtml(show(value)),
  escape: (value) => escapeHtml(show(value)),
  first: (value) => itemsOf(value)[0],
  float: number,
  int: (value, fallback) => {
    const result = number(value, fallback);
    return Math.trunc(Number(result));
  },
  join: (value, separator) => itemsOf(value).map(show).join(show(separator)),
  last: (value) => itemsOf(value).at(-1),
  length: lengthOf,
  lookup: (value, name) =>
    Array.isArray(value) ? value[Number(name)] : fieldsOf(value)[show(name)],
  lower: (value) => show(value).toLowerCase(),
  replace: (value, from, to) => show(value).replaceAll(show(from), show(to)),
  reverse: (value) =>
    isText(value)
      ? itemsOf(value).toReversed().join("")
      : itemsOf(value).toReversed(),
  round,
  safe: (value) => value,
  string: show,
  title: (value) => show(value).split(" ").map(capitalize).join(" "),
  trim: (value) => show(value).trim(),
  truncate,
  upper: (value) => show(value).toUpperCase(),
  urlencode: (value) => encodeURIComponent(show(value)),
} satisfies Record<string, Filter>;
type Name = keyof typeof filters;

export const isKnownFilter = (name: string): name is Name =>
  Object.hasOwn(filters, name);

export const applyFilter = (name: Name, value: Value, args: Value[]): Value => {
  const filter: Filter = filters[name];
  return filter(value, ...args);
};
