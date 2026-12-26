import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import type { Settings } from "./settings.js";

const holds = (rule: Fields, address: string, settings: Settings) => {
  if (rule.type !== "URL") {
    return false;
  }
  const { isAny, items } = {
    isAny: rule.operator === "any",
    items: listOf(rule.rules).map((item) => fieldsOf(item)),
  };
  const matches = ({ operator, value }: Fields) =>
    settings.matches(textOf(value) ?? "", address, {
      isEvery: operator === "isNot",
      isNegated: operator !== "is",
    });
  return isAny
    ? items.some((item) => matches(item))
    : items.every((item) => matches(item));
};
/** Whether an engagement belongs on the current page. Without rules it does. */
export const matchesRules = (
  rules: Value,
  address: string,
  settings: Settings
) => {
  const { operator, rules: groups } =
    parseFields(textOf(rules)) ?? fieldsOf(rules);
  const list = listOf(groups).map((group) => fieldsOf(group));
  if (list.length === 0) {
    return true;
  }
  return operator === "any"
    ? list.some((group) => holds(group, address, settings))
    : list.every((group) => holds(group, address, settings));
};
