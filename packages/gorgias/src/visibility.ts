import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const matches = (condition: Value, address: string) => {
  const { operator, value } = fieldsOf(condition);
  const wanted = textOf(value);
  if (wanted === undefined) {
    return null;
  }
  switch (textOf(operator)) {
    case "equal": {
      return address === wanted;
    }
    case "not-equal": {
      return address !== wanted;
    }
    case "contain": {
      return address.includes(wanted);
    }
    case "not-contain": {
      return !address.includes(wanted);
    }
    default: {
      return null;
    }
  }
};

/** Decide whether the account shows its chat at this address. */
export const showsAt = (rule: Fields, address: string) => {
  const method = textOf(rule.method);
  if (
    method !== "show-on-specific-pages" &&
    method !== "hide-on-specific-pages"
  ) {
    return true;
  }
  const results = listOf(rule.conditions)
    .map((condition) => matches(condition, address))
    .filter((result) => result !== null);
  const found =
    textOf(rule.matchConditions) === "every"
      ? results.every(Boolean)
      : results.some(Boolean);
  return method === "show-on-specific-pages" ? found : !found;
};
