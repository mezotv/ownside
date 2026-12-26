import { listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isBlank } from "./forms-field.js";
import type { FormField, FormValue } from "./forms-field.js";

type Amount = number | string;
type Rule<Item> = (value: Item, wanted: Item) => boolean;

const day = 86_400_000;
const comparisons = new Map<string, Rule<Amount>>([
  ["EQ", (value, wanted) => value === wanted],
  ["GT", (value, wanted) => value > wanted],
  ["GTE", (value, wanted) => value >= wanted],
  ["LT", (value, wanted) => value < wanted],
  ["LTE", (value, wanted) => value <= wanted],
  ["NEQ", (value, wanted) => value !== wanted],
]);
const texts = new Map<string, Rule<string>>([
  ["CONTAINS", (value, wanted) => value.includes(wanted)],
  ["DOESNT_CONTAIN", (value, wanted) => !value.includes(wanted)],
  ["STR_ENDS_WITH", (value, wanted) => value.endsWith(wanted)],
  ["STR_STARTS_WITH", (value, wanted) => value.startsWith(wanted)],
]);
const hasAll: Rule<string[]> = (value, wanted) =>
  wanted.every((item) => value.includes(item));
const hasAny: Rule<string[]> = (value, wanted) =>
  wanted.some((item) => value.includes(item));
const isSame: Rule<string[]> = (value, wanted) =>
  value.length === wanted.length && hasAll(value, wanted);
const sets = new Map<string, Rule<string[]>>([
  ["SET_ALL", hasAll],
  ["SET_ANY", hasAny],
  ["SET_EQ", isSame],
  ["SET_NEQ", (value, wanted) => !isSame(value, wanted)],
  ["SET_NOT_ALL", (value, wanted) => !hasAll(value, wanted)],
  ["SET_NOT_ANY", (value, wanted) => !hasAny(value, wanted)],
]);
const isInside = (value: number, limits: number[]) =>
  Math.min(...limits) < value && value < Math.max(...limits);
const compare = (operator: string, value: number, limits: number[]) => {
  if (operator === "BETWEEN") {
    return isInside(value, limits);
  }
  return operator === "NOT_BETWEEN" && !isInside(value, limits);
};
/** The local midnight at which a day that a visitor picked begins. */
export const startOfDay = (value: string) => {
  const [year = Number.NaN, month = Number.NaN, date = Number.NaN] = value
    .split("-")
    .map(Number);
  return new Date(year, month - 1, date);
};
const checkDate = (operator: string, value: string, wanted: string[]) => {
  const time = startOfDay(value).getTime();
  if (operator.startsWith("WITHIN_TIME")) {
    const [amount, unit] = wanted;
    const start = Date.now() - Number(amount) * (unit === "w" ? 7 : 1) * day;
    return operator === "WITHIN_TIME"
      ? start < time && time <= Date.now()
      : time < start;
  }
  return compare(
    operator,
    time,
    wanted.map((item) => new Date(item).getTime())
  );
};

const checkText = (type: string, value: FormValue, filter: Fields) => {
  const operator = textOf(filter.operator) ?? "";
  const text = String(value).toLowerCase();
  if (type === "number") {
    const amount = Math.trunc(Number(value));
    return (
      comparisons.get(operator)?.(amount, numberOf(filter.numberValue) ?? 0) ??
      compare(operator, amount, listOf(filter.numberValues).map(Number))
    );
  }
  if (type === "date" && /BETWEEN|WITHIN/u.test(operator)) {
    return checkDate(operator, text, listOf(filter.strValues).map(String));
  }
  const expected = (textOf(filter.strValue) ?? "").toLowerCase();
  return (
    comparisons.get(operator)?.(text, expected) ??
    texts.get(operator)?.(text, expected) ??
    false
  );
};

/** Whether the value of a field shows the field that depends on it. */
export const matchesFilter = (
  { fieldType, type }: FormField,
  value: FormValue,
  filter?: Fields
) => {
  if (isBlank(value) || !filter) {
    return !isBlank(value);
  }
  const operator = textOf(filter.operator) ?? "";
  const wanted = listOf(filter.strValues).map(String);
  if (fieldType === "booleancheckbox") {
    const isWanted = (wanted[0] === "true") === (value === true);
    return operator === "NEQ" ? !isWanted : isWanted;
  }
  if (operator === "IS_NOT_EMPTY") {
    return true;
  }
  if (type === "enumeration") {
    const chosen = [value].flat().map(String);
    return sets.get(operator)?.(chosen, wanted) ?? false;
  }
  return checkText(type, value, filter);
};
