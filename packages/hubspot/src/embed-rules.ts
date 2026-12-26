import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { numberOf, wholeNumberOf } from "./embed-numbers.js";
import type { Rule } from "./embed-parts.js";

/** What the rules may know about the question that a condition names. */
export interface Subject {
  isHidden: boolean;
  isKnown: boolean;
  /** Hidden for another reason than that the account knows the answer. */
  isLeftOut: boolean;
  values: readonly string[];
}
export type Look = (name: string) => Subject | undefined;

const day = 86_400_000;
const unitDays = new Map([
  ["day", 1],
  ["week", 7],
  ["year", 365],
]);
const lower = (values: readonly string[]) =>
  values.map((value) => value.toLowerCase());
const hasText = (values: readonly string[]) => values.join("").trim() !== "";
const meetsPresence = (operator: string, values: readonly string[]) =>
  operator === "hasAValue"
    ? hasText(values)
    : operator === "hasNoValue" && !hasText(values);
const compareTexts = (
  operator: string,
  values: readonly string[],
  wanted: readonly string[]
) => {
  const [first = ""] = lower(values);
  const all = lower(wanted);
  const sharesOne = values.some((value) => wanted.includes(value));
  const holdsOne = lower(values).some((value) =>
    all.some((text) => value.includes(text))
  );
  const holdsAll = wanted.every((value) => values.includes(value));
  const isSame =
    values.length === wanted.length &&
    values.every((value) => wanted.includes(value));
  // A question without any answer meets no condition that denies something.
  const isAnswered = values.length > 0;
  switch (operator) {
    case "isAnyOf": {
      return sharesOne;
    }
    case "isNoneOf": {
      return isAnswered && !sharesOne;
    }
    case "containsAnyOf": {
      return holdsOne;
    }
    case "doesNotContainAnyOf": {
      return isAnswered && !holdsOne;
    }
    case "startsWithAnyOf": {
      return isAnswered && all.some((text) => first.startsWith(text));
    }
    case "endsWithAnyOf": {
      return isAnswered && all.some((text) => first.endsWith(text));
    }
    case "isEqualToAllOf": {
      return isSame;
    }
    case "isNotEqualToAllOf": {
      return isAnswered && !isSame;
    }
    case "containsAllOf": {
      return holdsAll;
    }
    case "doesNotContainAllOf": {
      return isAnswered && !holdsAll;
    }
    default: {
      return false;
    }
  }
};
const compareNumbers = (
  operator: string,
  own: number,
  wanted: number,
  isAnswered: boolean
) => {
  switch (operator) {
    case "isEqualTo": {
      return own === wanted;
    }
    case "isNotEqualTo": {
      return isAnswered && own !== wanted;
    }
    case "isGreaterThan":
    case "isAfter":
    case "isMoreThanXDaysAgo":
    case "isMoreThanXDaysFromNow": {
      return own > wanted;
    }
    case "isLessThan":
    case "isBefore":
    case "isLessThanXDaysAgo":
    case "isLessThanXDaysFromNow": {
      return own < wanted;
    }
    case "isGreaterThanOrEqualTo": {
      return own >= wanted;
    }
    case "isLessThanOrEqualTo": {
      return own <= wanted;
    }
    default: {
      return false;
    }
  }
};
const textsIn = (value: Value) => listOf(value).filter(isText);
const enumerationOnly = new Set([
  "containsAllOf",
  "doesNotContainAllOf",
  "isEqualToAllOf",
  "isNotEqualToAllOf",
]);
/** Whether a number or a time meets a condition. */
const isInRange = (
  condition: Fields,
  operator: string,
  values: readonly string[]
) => {
  const [first = ""] = values;
  const isAnswered = values.length > 0;
  const wanted = Number(condition.value);
  switch (condition.type) {
    case "number": {
      return compareNumbers(operator, numberOf(first), wanted, isAnswered);
    }
    case "dateTime": {
      return (
        (operator === "isAfter" || operator === "isBefore") &&
        compareNumbers(operator, wholeNumberOf(first), wanted, isAnswered)
      );
    }
    case "dateTimeWithUnit": {
      // HubSpot counts the days since a date, for both directions.
      const days = Math.floor((Date.now() - wholeNumberOf(first)) / day);
      const unit = unitDays.get(textOf(condition.unit) ?? "") ?? Number.NaN;
      return (
        days >= 0 && compareNumbers(operator, days, wanted * unit, isAnswered)
      );
    }
    case "numberRange":
    case "dateTimeRange": {
      const own = numberOf(first);
      const isBetween =
        own >= Number(condition.lowerBoundValue) &&
        own <= Number(condition.upperBoundValue);
      return operator === "isBetween"
        ? isBetween
        : operator === "isNotBetween" && !isBetween;
    }
    default: {
      return false;
    }
  }
};
const isMet = (condition: Fields, subject: Subject) => {
  const { values } = subject;
  const [first = ""] = values;
  const operator = textOf(condition.operator) ?? "";
  const isAnswered = values.length > 0;
  switch (condition.type) {
    case "multiString": {
      return (
        !enumerationOnly.has(operator) &&
        (meetsPresence(operator, values) ||
          compareTexts(operator, values, textsIn(condition.values)))
      );
    }
    case "enumeration": {
      return (
        !/^(?:starts|ends|has|contains\w*Any|doesNotContainAny)/u.test(
          operator
        ) && compareTexts(operator, values, textsIn(condition.values))
      );
    }
    case "presence": {
      return meetsPresence(operator, values);
    }
    case "boolean": {
      const isSame = first === String(condition.value);
      return operator === "isEqualTo"
        ? isSame
        : operator === "isNotEqualTo" && isAnswered && !isSame;
    }
    case "shortened": {
      return operator === "isShortened"
        ? subject.isKnown
        : operator === "notShortened" && !subject.isKnown;
    }
    default: {
      return isInRange(condition, operator, values);
    }
  }
};
/** Whether the answers meet a filter, which may contain others. */
const passes = (filter: Fields, look: Look): boolean => {
  if (filter.type === "group") {
    const filters = listOf(filter.filters).map(fieldsOf);
    if (filter.branchType === "and") {
      return filters.every((item) => passes(item, look));
    }
    return (
      filter.branchType === "or" && filters.some((item) => passes(item, look))
    );
  }
  const subject = look(textOf(filter.propertyReference) ?? "");
  if (filter.type !== "filter" || !subject) {
    return false;
  }
  const condition = fieldsOf(filter.operation);
  return (
    !(condition.type === "shortened" ? subject.isLeftOut : subject.isHidden) &&
    isMet(condition, subject)
  );
};
/** The rules that the answers meet, by ID. */
export const applyRules = (rules: readonly Rule[], look: Look) =>
  new Set(
    rules.filter(({ filter }) => passes(filter, look)).map(({ id }) => id)
  );
/** Of several rules, the first that is met counts, or else the first. */
export const decidingRule = (
  ids: readonly string[],
  rules: readonly Rule[],
  met: ReadonlySet<string>
) => {
  const own = rules.filter(({ id }) => ids.includes(id));
  return own.find(({ id }) => met.has(id)) ?? own[0];
};
/** Whether a rule hides a part. */
export const hidesPart = ({ id, kind }: Rule, met: ReadonlySet<string>) =>
  kind === "hideElement" ? met.has(id) : kind === "showElement" && !met.has(id);
