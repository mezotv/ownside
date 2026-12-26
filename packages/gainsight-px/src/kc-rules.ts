import type { Fields, Value } from "@ownside/core/values";
import { isNumber, listOf, textOf } from "@ownside/core/values";

import { matchesText } from "./conditions.js";
import { recordsOf } from "./kc-content.js";

const special = /[.+?^${}()|[\]\\]/gu;
const isAddress = (address: string, pattern: string) =>
  pattern.includes("*")
    ? new RegExp(
        pattern
          .replaceAll(special, String.raw`\$&`)
          .replaceAll("*", String.raw`\S*`),
        "u"
      ).test(address)
    : address === pattern;
const fitsAddress = (rules: Fields[], address: string) =>
  rules.length === 0 ||
  rules.some(({ operator, value }) =>
    listOf(value).some(
      (pattern) =>
        isAddress(address, String(pattern)) === (operator !== "isNot")
    )
  );

const day = 86_400_000;
const dayOf = (value: Value) => {
  const date = new Date(isNumber(value) ? value : String(value ?? ""));
  return Math.floor(date.getTime() / day);
};
const today = () => Math.floor(Date.now() / day);
const matchesDate = (value: Value, operator: string, limits: Value[]) => {
  const actual = dayOf(value);
  const [first, last] = limits;
  const past = today() - Number(first);
  switch (operator) {
    case "on": {
      return actual === dayOf(first);
    }
    case "before": {
      return actual < dayOf(first);
    }
    case "after": {
      return actual > dayOf(first);
    }
    case "between": {
      return actual >= dayOf(first) && actual <= dayOf(last);
    }
    // These count in days back from today.
    case "exactly": {
      return actual === past;
    }
    case "moreThan": {
      return actual < past;
    }
    case "lessThan": {
      return actual > past;
    }
    default: {
      return false;
    }
  }
};
const matchesNumber = (value: number, operator: string, limit: number) => {
  if (Number.isNaN(value) || Number.isNaN(limit)) {
    return false;
  }
  switch (operator) {
    case "equals": {
      return value === limit;
    }
    case "notEquals": {
      return value !== limit;
    }
    case "greaterThan": {
      return value > limit;
    }
    case "smallerThan": {
      return value < limit;
    }
    default: {
      return false;
    }
  }
};
const written = (value: Value) =>
  value !== null && value instanceof Object
    ? JSON.stringify(value)
    : String(value).trim();
const fitsFact = ({ operator, type, value }: Fields, fact: Value) => {
  const name = textOf(operator) ?? "";
  switch (type) {
    case "string": {
      return listOf(value).some((expected) =>
        matchesText(written(fact), name, String(expected).trim())
      );
    }
    case "boolean": {
      return name === "equals" && fact === Boolean(value);
    }
    case "number": {
      return matchesNumber(Number(fact), name, Number(value));
    }
    case "datetime": {
      return matchesDate(fact, name, listOf(value));
    }
    default: {
      return false;
    }
  }
};
/** Facts join from the first to the last, without precedence. */
const fitsFacts = (rules: Fields[], facts: Fields) => {
  let isMatch = true;
  for (const [index, rule] of rules.entries()) {
    const fits = fitsFact(rule, facts[String(rule.id)]);
    if (index === 0) {
      isMatch = fits;
    } else {
      isMatch = rule.condition === "and" ? isMatch && fits : isMatch || fits;
    }
  }
  return isMatch;
};

/** Whether a task list or a recommendation is for this page and this visitor. */
export const fitsVisit = (ruleSets: Value, address: string, facts: Fields) => {
  const sets = recordsOf(ruleSets);
  const rulesOf = (id: string) =>
    recordsOf(sets.find((set) => set.id === id)?.rules);
  return (
    fitsAddress(rulesOf("url"), address) &&
    fitsFacts(rulesOf("globalContextEvent"), facts)
  );
};
