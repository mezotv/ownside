import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";

import { readDay, readMoment } from "./moments.js";

/** Whether the value of an event property fits. */
type Test = (value: Value, now: number) => boolean;
/** Builds the test for the value that the author gave. A wrong value gives none. */
type Operator = (given: Value) => Test | undefined;

const longest = 255;
const longestSpan = 1_048_320;
const microseconds = 3_600_000_000;
const plain = (text: string) => text.replaceAll(/\s/gu, " ").trim();
const isKnown = (value: Value) => value !== undefined && value !== null;

const wordOf = (value: Value) =>
  isText(value) && [...value].length <= longest
    ? plain(value) || undefined
    : undefined;
const textIn = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value)
    ? plain(String(value))
    : undefined;
const numeral = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/iu;
const numberIn = (value: Value) => {
  const number =
    isText(value) && numeral.test(plain(value)) ? Number(plain(value)) : value;
  return isNumber(number) && Number.isFinite(number) ? number : undefined;
};
const countOf = (value: Value) =>
  isNumber(value) && Number.isInteger(value) && value >= 0 ? value : undefined;

const isSet: Operator = () => isKnown;
const isNotSet: Operator = () => (value) => !isKnown(value);
const presence = { is_not_set: isNotSet, is_set: isSet };

const word =
  (matches: (value: string, given: string) => boolean): Operator =>
  (given) => {
    const wanted = wordOf(given);
    return wanted === undefined
      ? undefined
      : (value) => {
          const text = textIn(value);
          return text !== undefined && matches(text, wanted);
        };
  };
const anyWord =
  (isWanted: boolean): Operator =>
  (given) => {
    const words = listOf(given).map(wordOf);
    return words.length > 0 && words.every(isPresent)
      ? (value) => {
          const text = textIn(value);
          return text !== undefined && words.includes(text) === isWanted;
        }
      : undefined;
  };
const amount =
  (matches: (value: number, given: number) => boolean): Operator =>
  (given) =>
    isNumber(given) && Number.isFinite(given)
      ? (value) => {
          const number = numberIn(value);
          return number !== undefined && matches(number, given);
        }
      : undefined;

const member =
  (isWanted: boolean): Operator =>
  (given) => {
    const wanted = wordOf(given);
    return wanted === undefined
      ? undefined
      : (value) =>
          Array.isArray(value) &&
          value.some((item) => isText(item) && plain(item) === wanted) ===
            isWanted;
  };
const length =
  (matches: (value: number, given: number) => boolean): Operator =>
  (given) => {
    const count = countOf(given);
    return count === undefined
      ? undefined
      : (value) => Array.isArray(value) && matches(value.length, count);
  };

const units = new Map([
  ["day", 24],
  ["hour", 1],
  ["week", 168],
]);
const hoursOf = (quantity: Value, unit: Value) => {
  const count = countOf(quantity);
  const size = isText(unit) ? units.get(unit) : undefined;
  return count === undefined || size === undefined ? undefined : count * size;
};
/** Compare how many hours ago a time was. Future times are negative. */
const age =
  (matches: (hours: number) => boolean): Test =>
  (value, now) => {
    const moment = readMoment(value);
    return (
      moment !== undefined && matches((now * 1000 - moment) / microseconds)
    );
  };
const span =
  (matches: (hours: number, given: number) => boolean): Operator =>
  (given) => {
    const { quantity, units: unit } = fieldsOf(given);
    const hours = hoursOf(quantity, unit);
    return hours !== undefined &&
      hours > 0 &&
      hours <= longestSpan &&
      Object.keys(fieldsOf(given)).length === 2
      ? age((value) => matches(value, hours))
      : undefined;
  };

const written =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/u;
const earliest = Date.UTC(1900, 0, 1) * 1000;
const latest = Date.UTC(2100, 0, 1) * 1000;
const boundaryOf = (value: Value) => {
  const moment = isText(value) && written.test(value) && readMoment(value);
  return isNumber(moment) && moment >= earliest && moment <= latest
    ? moment
    : undefined;
};
const day =
  (matches: (value: number, given: number) => boolean): Operator =>
  (given) => {
    const wanted = boundaryOf(given) === undefined ? undefined : readDay(given);
    return wanted === undefined
      ? undefined
      : (value) => {
          const own = readDay(value);
          return own !== undefined && matches(own, wanted);
        };
  };

const betweenAges: Operator = (given) => {
  const { end, endUnits, start, startUnits } = fieldsOf(given);
  const from = hoursOf(start, startUnits);
  const to = hoursOf(end, endUnits);
  return from !== undefined &&
    to !== undefined &&
    from < to &&
    to <= longestSpan &&
    Object.keys(fieldsOf(given)).length === 4
    ? age((hours) => from <= hours && hours < to)
    : undefined;
};
const betweenDates: Operator = (given) => {
  const { end, start } = fieldsOf(given);
  const from = boundaryOf(start);
  const to = boundaryOf(end);
  return from !== undefined &&
    to !== undefined &&
    from <= to &&
    Object.keys(fieldsOf(given)).length === 2
    ? (value) => {
        const moment = readMoment(value);
        return moment !== undefined && from <= moment && moment <= to;
      }
    : undefined;
};
const flag: Operator = (given) =>
  isFlag(given)
    ? (value) =>
        isFlag(value)
          ? value === given
          : isText(value) && plain(value) === String(given)
    : undefined;

const operators = new Map<string, Readonly<Record<string, Operator>>>([
  ["boolean", { ...presence, equals: flag }],
  [
    "date",
    {
      ...presence,
      after: day((value, given) => value > given),
      at_least: span((value, given) => value > given),
      before: day((value, given) => value < given),
      between_relative: betweenAges,
      between_static: betweenDates,
      in_the_last: span((value, given) => value > 0 && value < given),
      in_the_next: span((value, given) => value < 0 && -value < given),
    },
  ],
  [
    "list",
    {
      ...presence,
      contains: member(true),
      length_equals_zero: () => (value) =>
        Array.isArray(value) && value.length === 0,
      length_greater_than: length((value, given) => value > given),
      length_greater_than_or_equal: length((value, given) => value >= given),
      length_greater_than_zero: () => (value) =>
        Array.isArray(value) && value.length > 0,
      length_less_than: length((value, given) => value < given),
      length_less_than_or_equal: length((value, given) => value <= given),
      not_contains: member(false),
    },
  ],
  [
    "numeric",
    {
      ...presence,
      equals: amount((value, given) => value === given),
      greater_than: amount((value, given) => value > given),
      greater_than_or_equal: amount((value, given) => value >= given),
      less_than: amount((value, given) => value < given),
      less_than_or_equal: amount((value, given) => value <= given),
      not_equals: amount((value, given) => value !== given),
    },
  ],
  [
    "string",
    {
      ...presence,
      contains: word((value, given) => value.includes(given)),
      ends_with: word((value, given) => value.endsWith(given)),
      equals: word((value, given) => value === given),
      is_in: anyWord(true),
      is_not_in: anyWord(false),
      not_contains: word((value, given) => !value.includes(given)),
      not_ends_with: word((value, given) => !value.endsWith(given)),
      not_equals: word((value, given) => value !== given),
      not_starts_with: word((value, given) => !value.startsWith(given)),
      starts_with: word((value, given) => value.startsWith(given)),
    },
  ],
]);

type Check = (properties: Fields, now: number) => boolean;
const readCondition = (given: Value): Check | undefined => {
  const { dataType, operator, property, value } = fieldsOf(given);
  if (!isText(property) || !property || [...property].length > longest) {
    return;
  }
  const group = operators.get(String(dataType));
  const name = String(operator);
  const test =
    group && Object.hasOwn(group, name) ? group[name]?.(value) : undefined;
  return (
    test &&
    ((properties, now) => {
      const own = Object.hasOwn(properties, property)
        ? properties[property]
        : undefined;
      return (name === "is_not_set" || isKnown(own)) && test(own, now);
    })
  );
};

/** Read conditions on event properties. An unknown one means that no event fits. */
export const readConditions = (given: Value): Check | undefined => {
  const { groups, operator, version } = fieldsOf(given);
  if (!isFields(given) || version !== 1 || operator !== "and") {
    return;
  }
  const checks = listOf(groups)
    .map(fieldsOf)
    .map((group) =>
      group.operator === "or" ? listOf(group.conditions).map(readCondition) : []
    );
  if (
    checks.length === 0 ||
    checks.some((group) => group.length === 0 || !group.every(isPresent))
  ) {
    return;
  }
  return (properties, now) =>
    checks.every((group) => group.some((check) => check?.(properties, now)));
};
