import type { Choice } from "./guide-model.js";
import {
  arrayOf,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
} from "./items.js";
import type { Item } from "./items.js";

export type AnswerValue = Choice[] | number | string | string[] | null;
/** Answers by the position of their action. */
export type Answers = ReadonlyMap<number, { value?: AnswerValue }>;

const hasLabel = (value: Item[], wanted: string) =>
  value.some((entry) => member(entry, "label") === wanted);
const equals = (value: Item, wanted: string) =>
  Array.isArray(value) ? hasLabel(value, wanted) : String(value) === wanted;
const isEmpty = (value: Item) =>
  Array.isArray(value) ? value.length === 0 : !value && value !== 0;
const isWithin = (value: Item, low: number, high: number) =>
  Number(value) >= low && Number(value) <= high;

const tests: ReadonlyMap<string, (value: Item, wanted: string) => boolean> =
  new Map(
    Object.entries({
      EQUALS: equals,
      GREATER_THAN: (value: Item, wanted: string) =>
        Number(value) > Number(wanted),
      GREATER_THAN_OR_EQUAL: (value: Item, wanted: string) =>
        Number(value) >= Number(wanted),
      IS_EMPTY: isEmpty,
      IS_NOT_EMPTY: (value: Item) => !isEmpty(value),
      IS_NPS_DETRACTOR: (value: Item) => isWithin(value, 0, 6),
      IS_NPS_PASSIVE: (value: Item) => isWithin(value, 7, 8),
      IS_NPS_PROMOTER: (value: Item) => isWithin(value, 9, 10),
      LESS_THAN: (value: Item, wanted: string) =>
        Number(value) < Number(wanted),
      LESS_THAN_OR_EQUAL: (value: Item, wanted: string) =>
        Number(value) <= Number(wanted),
      NOT_EQUALS: (value: Item, wanted: string) => !equals(value, wanted),
    })
  );

const sourceOf = (expression: Item) =>
  member(
    member(member(expression, "condition"), "action"),
    "sourceActionIndex"
  );
const expressionsOf = (group: Item) => arrayOf(member(group, "expressions"));

const matchesValue = (condition: Item, answers: Answers) => {
  const { action, operator, userTrait, value } = itemsOf(condition);
  const test = isString(operator) ? tests.get(operator) : undefined;
  const wanted = String(value ?? "");
  if (!test) {
    return false;
  }
  if (action) {
    const source = member(action, "sourceActionIndex");
    const answer = isNumeric(source) ? answers.get(source) : undefined;
    // SAFETY: Answers are plain texts, numbers and lists of them.
    return test(answer?.value as Item, wanted);
  }
  // The original does not hand the traits of the user to its conditions either.
  return Boolean(userTrait) && test(undefined, wanted);
};
/** Decide whether an action is shown, from the answers so far. */
export const isShown = (expression: Item, answers: Answers): boolean => {
  if (!isItems(expression) || Object.keys(expression).length === 0) {
    return true;
  }
  const { all, any, condition, not } = expression;
  if (condition) {
    return matchesValue(condition, answers);
  }
  if (all) {
    const parts = expressionsOf(all);
    return parts.length > 0 && parts.every((part) => isShown(part, answers));
  }
  if (any) {
    return expressionsOf(any).some((part) => isShown(part, answers));
  }
  if (not) {
    const source = sourceOf(not);
    const isUnanswered = isNumeric(source) && !answers.has(source);
    return isUnanswered || !isShown(not, answers);
  }
  return false;
};

/** Whether a condition needs an answer from before the given action. */
export const needsEarlier = (expression: Item, index: number): boolean => {
  if (!isItems(expression)) {
    return false;
  }
  const source = sourceOf(expression);
  if (isNumeric(source)) {
    return source < index;
  }
  if (expression.not) {
    return needsEarlier(expression.not, index);
  }
  const { all, any } = expression;
  const parts = all ? expressionsOf(all) : expressionsOf(any);
  return parts.some((part) => needsEarlier(part, index));
};
