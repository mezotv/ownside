import { isNumeric, isString } from "./items.js";
import type { Item } from "./items.js";

type Operator = (value: Item, wanted: string) => boolean;

const lower = (value: Item) => String(value).toLowerCase();
const equals: Operator = (value, wanted) =>
  isString(value)
    ? lower(value) === lower(wanted)
    : isNumeric(value) && value === Number(wanted);
const isSameText: Operator = (value, wanted) =>
  isString(value) && lower(value) === lower(wanted);
const contains: Operator = (value, wanted) =>
  wanted !== "" && lower(value).includes(lower(wanted));

/** Match a pattern in which `*` stands for any text and `?` for one character. */
const matchesPattern: Operator = (value, wanted) => {
  if (!isString(value)) {
    return false;
  }
  const parts = wanted.split(/(?<wildcard>[*?])/u).map((part) => {
    if (part === "*") {
      return "[^]*";
    }
    return part === "?"
      ? "[^]"
      : part.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  });
  return new RegExp(`^${parts.join("")}$`, "u").test(value);
};
const letter = /[a-z]/u;
const containsWord: Operator = (value, wanted) => {
  const text = lower(value);
  const start = text.indexOf(lower(wanted));
  return (
    wanted !== "" &&
    start !== -1 &&
    !letter.test(text[start - 1] ?? "") &&
    !letter.test(text[start + wanted.length] ?? "")
  );
};
const compare =
  (test: (value: number, wanted: number) => boolean): Operator =>
  (value, wanted) =>
    test(Number(value), Number(wanted));

const numeric = new Map<string, Operator>([
  ["gt", compare((value, wanted) => value > wanted)],
  ["gte", compare((value, wanted) => value >= wanted)],
  ["lt", compare((value, wanted) => value < wanted)],
  ["lte", compare((value, wanted) => value <= wanted)],
  ["neq", compare((value, wanted) => value !== wanted)],
]);
const textual = new Map<string, Operator>([
  ["componentnameis", isSameText],
  ["contains", contains],
  ["doesnotcontain", (value, wanted) => !contains(value, wanted)],
  [
    "endswith",
    (value, wanted) => wanted !== "" && lower(value).endsWith(lower(wanted)),
  ],
  ["eq", equals],
  ["is", equals],
  ["isnot", (value, wanted) => !equals(value, wanted)],
  [
    "startswith",
    (value, wanted) => wanted !== "" && lower(value).startsWith(lower(wanted)),
  ],
  ["textis", isSameText],
]);
export const operators: ReadonlyMap<string, Operator> = new Map([
  ...numeric,
  ...textual,
  ["any", () => true],
  ["containswholeword", containsWord],
  ["istrue", (value) => value === true],
  ["like", matchesPattern],
]);

/** Compare a value with one parameter of a compound trigger. */
export const matchesParam = (
  param: { operator: string; strings: string[] } | undefined,
  value: Item
) => {
  if (!param) {
    return false;
  }
  const { operator, strings } = param;
  if (operator === "istrue") {
    return value === true;
  }
  const isNumber = numeric.get(operator);
  if (isNumber && strings.some((wanted) => isNumber(value, wanted))) {
    return true;
  }
  if (operator === "contains" && strings[0] === "") {
    return true;
  }
  const isText = textual.get(operator);
  return Boolean(
    isText && isString(value) && strings.some((wanted) => isText(value, wanted))
  );
};
