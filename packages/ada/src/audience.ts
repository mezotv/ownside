import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { MetaFields } from "./options.js";

const devices: [RegExp, string][] = [
  [/ cros /iu, "chromeos"],
  [/iphone/iu, "iphone"],
  [/ipad/iu, "ipad"],
  [/mac\b|os\s*x/iu, "macos"],
  [/win/iu, "windows"],
  [/android/iu, "android"],
  [/x11\b|linux/iu, "linux"],
];
const browsers: [RegExp, string][] = [
  [/googlebot/iu, "google"],
  [/bingbot/iu, "bing"],
  [/opera|opr/iu, "opera"],
  [/edge|edg/iu, "edge"],
  [/chrome|crios/iu, "chrome"],
  [/firefox/iu, "firefox"],
  [/safari|version/iu, "safari"],
  [/webkit/iu, "webkit"],
  [/msie|trident/iu, "msie"],
];
const nameFor = (names: [RegExp, string][], agent: string) =>
  names.find(([pattern]) => pattern.test(agent))?.[1];

const languages = new Map([
  ["fil", "tl"],
  ["in", "id"],
  ["iw", "he"],
  ["nb", "no"],
  ["nn", "no"],
]);
/** Audiences only tell the scripts of Chinese apart. */
const baseLanguage = (value: string) => {
  const code = value.trim().toLowerCase().replaceAll("_", "-");
  if (code === "zh-tw" || code === "zh-hk" || code.startsWith("zh-hant")) {
    return "zh-tw";
  }
  const [base = ""] = code.split("-");
  return languages.get(base) ?? base;
};

const fieldName = (name: string) =>
  name.toLowerCase().trim().replaceAll(/[. ]/gu, "_");

/** What an audience can ask about this visitor. */
export const attributesOf = (
  agent: string,
  language: string,
  fields: MetaFields
): Fields => {
  const attributes: Fields = {
    browser: nameFor(browsers, agent),
    device: nameFor(devices, agent),
    language: baseLanguage(language),
  };
  for (const [name, value] of Object.entries(fields)) {
    attributes[fieldName(name)] = value;
  }
  return attributes;
};

const quantityOf = (value: Value) => {
  const text = textOf(value)?.trim();
  const quantity = text ? Number(text) : (numberOf(value) ?? Number.NaN);
  return Number.isFinite(quantity) ? quantity : undefined;
};

const compare = (known: Value, rule: Fields) => {
  const exact = rule.case_sensitive === true;
  const written = (value: Value) =>
    exact ? String(value) : String(value).toLowerCase();
  const wanted = rule.value;
  const equal = () =>
    isNumber(known) && isNumber(wanted)
      ? known === wanted
      : written(known) === written(wanted);
  const contains = () =>
    Array.isArray(known)
      ? known.some((item) => written(item) === written(wanted))
      : written(known).includes(written(wanted));
  const difference = () => {
    const left = quantityOf(known);
    const right = quantityOf(wanted);
    return left === undefined || right === undefined ? 0 : left - right;
  };
  switch (rule.operator) {
    case "contains": {
      return contains();
    }
    case "does_not_contain": {
      return !contains();
    }
    case "does_not_equal": {
      return !equal();
    }
    case "ends_with": {
      return written(known).endsWith(written(wanted));
    }
    case "equals": {
      return equal();
    }
    case "greater_than": {
      return difference() > 0;
    }
    case "is_set": {
      return true;
    }
    case "less_than": {
      return difference() < 0;
    }
    case "starts_with": {
      return written(known).startsWith(written(wanted));
    }
    default: {
      return false;
    }
  }
};

const matchesRule = (rule: Fields, attributes: Fields) => {
  const name = textOf(rule.variable) ?? "";
  const known = Object.hasOwn(attributes, name) ? attributes[name] : undefined;
  if (!isPresent(known)) {
    return rule.operator === "is_not_set";
  }
  const { value } = rule;
  return compare(
    known,
    name === "language" && isText(value)
      ? { ...rule, value: baseLanguage(value) }
      : rule
  );
};

/** Rules can hold groups of rules. */
export const matchesAudience = (group: Fields, attributes: Fields): boolean => {
  if (!Array.isArray(group.children)) {
    return false;
  }
  const results = listOf(group.children)
    .filter((child) => isFields(child))
    .map((child) =>
      "children" in child
        ? matchesAudience(child, attributes)
        : matchesRule(fieldsOf(child), attributes)
    );
  return group.combinator === "any"
    ? results.some(Boolean)
    : results.every(Boolean);
};
