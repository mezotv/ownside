import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

/** What people chose, by the ID of the question. */
export type SurveyAnswers = Map<string, Value[]>;

const matchesChoices = (operator: Value, wanted: Value[], chosen: Value[]) => {
  const isAny = wanted.some((item) => chosen.includes(item));
  const isSame =
    wanted.length === chosen.length &&
    wanted.every((item) => chosen.includes(item));
  switch (operator) {
    case "is": {
      return isSame;
    }
    case "isNot": {
      return !isSame;
    }
    case "in": {
      return isAny;
    }
    case "notIn": {
      return !isAny;
    }
    default: {
      return true;
    }
  }
};
const matchesNumber = (
  operator: Value,
  [low, high]: Value[],
  chosen: Value
) => {
  const value = Number(chosen);
  const limit = Number(low);
  switch (operator) {
    case "equals": {
      return value === limit;
    }
    case "greaterThan": {
      return value > limit;
    }
    case "smallerThan": {
      return value < limit;
    }
    case "smallerThanEquals": {
      return value <= limit;
    }
    case "greaterThanEquals": {
      return value >= limit;
    }
    case "between": {
      return value >= limit && value <= Number(high);
    }
    default: {
      return false;
    }
  }
};
const matchesRule = (
  { id, operator, type, value }: Fields,
  answers: SurveyAnswers
) => {
  const chosen = answers.get(String(id));
  if (!chosen) {
    return false;
  }
  if (type === "multiValueSelector") {
    return matchesChoices(operator, listOf(value), chosen);
  }
  return type === "number" && matchesNumber(operator, listOf(value), chosen[0]);
};

/**
 * Evaluate a text such as `(1 AND 2) OR 3`. PX reads it from left to right, so
 * AND does not go before OR.
 */
export const evaluate = (expression: string, facts: Map<string, boolean>) => {
  const tokens =
    expression.match(/[()]|[^\s()]+/gu)?.map((token) => token) ?? [];
  let position = 0;
  const readGroup = (): boolean => {
    let result: boolean | undefined;
    let isAnd = false;
    while (position < tokens.length) {
      const token = tokens[position] ?? "";
      position += 1;
      if (token === ")") {
        break;
      }
      const name = token.toUpperCase();
      if (name === "AND" || name === "OR") {
        isAnd = name === "AND";
        continue;
      }
      const value = token === "(" ? readGroup() : facts.get(token);
      if (value === undefined) {
        continue;
      }
      if (result === undefined) {
        result = value;
      } else {
        result = isAnd ? result && value : result || value;
      }
    }
    return result ?? false;
  };
  return readGroup();
};

/** Find what follows a page: the first condition that is met, or the default. */
export const nextAction = (
  { defaultConditionAction, stepConditionSet }: Fields,
  answers: SurveyAnswers
) => {
  const met = listOf(stepConditionSet)
    .map((item) => fieldsOf(item))
    .toSorted(
      (one, other) => Number(one.conditionIndex) - Number(other.conditionIndex)
    )
    .find(({ logicalExpression, rules }) => {
      const facts = new Map(
        listOf(rules).map((item) => {
          const rule = fieldsOf(item);
          return [String(rule.ruleGroupIndex), matchesRule(rule, answers)];
        })
      );
      return evaluate(String(logicalExpression), facts);
    });
  return fieldsOf(met?.action ?? defaultConditionAction);
};
