import {
  isMissing,
  leadingNumber,
  listOf,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

type Test = (wanted: string, given: string) => boolean;

/** A repeated group that contains repetition can stall the page, so it never matches. */
const mayStall = (pattern: string) =>
  /\((?:[^()\\]|\\.)*[*+}](?:[^()\\]|\\.)*\)(?:[*+]|\{\d+,)/u.test(pattern);
const compiled = new Map<string, RegExp | undefined>();
const compile = (pattern: string) => {
  if (!compiled.has(pattern)) {
    let expression: RegExp | undefined;
    try {
      // oxlint-disable-next-line require-unicode-regexp -- PostHog accepts patterns without the u flag.
      expression = mayStall(pattern) ? undefined : new RegExp(pattern);
    } catch {
      // An invalid pattern matches nothing.
    }
    compiled.set(pattern, expression);
  }
  return compiled.get(pattern);
};
/** Test text against a pattern from the project's settings. */
export const matchesPattern = (text: string, pattern: string) =>
  compile(pattern)?.test(text) ?? false;

const contains: Test = (wanted, given) =>
  given.toLowerCase().includes(wanted.toLowerCase());
const some =
  (test: Test) => (wanted: readonly string[], given: readonly string[]) =>
    given.some((item) => wanted.some((value) => test(value, item)));
const none = (test: Test) => {
  const any = some(test);
  return (wanted: readonly string[], given: readonly string[]) =>
    !any(wanted, given);
};
const equal: Test = (wanted, given) => wanted === given;
const pattern: Test = (wanted, given) => matchesPattern(given, wanted);

const operators = new Map([
  ["exact", some(equal)],
  ["gt", some((wanted, given) => leadingNumber(given) > Number(wanted))],
  ["icontains", some(contains)],
  ["is_not", none(equal)],
  ["lt", some((wanted, given) => leadingNumber(given) < Number(wanted))],
  ["not_icontains", none(contains)],
  ["not_regex", none(pattern)],
  ["regex", some(pattern)],
]);
const negative = new Set(["is_not", "not_icontains", "not_regex"]);
const texts = (value: Value) =>
  (Array.isArray(value) ? value : [value]).map(String);

/** Compare one value with the values that a rule lists. */
export const matchesOperator = (
  operator: string,
  wanted: Value,
  given: Value
) => {
  if (isMissing(given)) {
    return negative.has(operator);
  }
  return (
    !isMissing(wanted) &&
    (operators.get(operator)?.(texts(wanted), texts(given)) ?? false)
  );
};

/** Whether every filter matches the event, or the person for filters of that type. */
export const matchesFilters = (
  filters: Value,
  event: Properties | undefined,
  person: Properties | undefined
) =>
  listOf(filters)
    .map(recordOf)
    .every(({ key, operator, type, value }) =>
      matchesOperator(
        textOf(operator) || "exact",
        value,
        (type === "person" ? person : event)?.[String(key)]
      )
    );
