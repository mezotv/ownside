import { isCallable } from "@ownside/core/callable";
import { isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { PageDefinition, TagLocator } from "./project.js";
import type { Runtime } from "./runtime.js";

const amount = (text: string, group: string, point: string) => {
  const pattern = new RegExp(
    String.raw`^\s*(?<sign>[+-]?)\s*(?<whole>(?<first>\d+)(?<groups>(?:[${group}]\d{3})+)?)(?:[${point}](?<fraction>\d+))?\s*$`,
    "u"
  );
  const parts = pattern.exec(text)?.groups;
  if (!parts) {
    return Number.NaN;
  }
  const { first = "", fraction, groups, sign = "", whole = "" } = parts;
  // "1,234" can mean both 1234 and 1.234 in some places, "1234,567" cannot.
  const isAmbiguous = groups
    ? !fraction && first.length > 3 && groups.length === 4
    : first.length <= 3 && fraction?.length === 3;
  return isAmbiguous
    ? Number.NaN
    : Number(
        `${sign}${whole.replaceAll(group, "")}${fraction ? `.${fraction}` : ""}`
      );
};
/** Read a number that people wrote, with either separator for decimals. */
const parseAmount = (text: string) => {
  const english = amount(text, ",", ".");
  return Number.isNaN(english) ? amount(text, ".", ",") : english;
};
const parseText = (type: string, text: string | undefined) => {
  if (type === "string") {
    return text ?? "";
  }
  const isCurrency = type === "currency";
  if (!isCurrency && type !== "number") {
    throw new Error(`Unknown ViewTag type: ${type}`);
  }
  const plain = isCurrency
    ? String(text)
        .replace(/^[^\d,.-]*/u, "")
        .replace(/[^\d,.-]*$/u, "")
    : String(text);
  const value = parseAmount(plain);
  if (Number.isNaN(value)) {
    throw new TypeError(`"${text}" cannot be parsed as ${type}`);
  }
  return isCurrency ? Math.round(100 * value) : value;
};
const elementText = (selector: string) => {
  const [element] = document.querySelectorAll(selector);
  if (!element) {
    return;
  }
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement
  ) {
    return element.value.trim();
  }
  return (element.textContent ?? "").trim().replaceAll(/\s+/gu, " ");
};

/** Convert the result of a tag function. Money must already be in cents. */
const convert = (type: string, value: Value) => {
  if (!isPresent(value)) {
    return value;
  }
  if (type === "string") {
    return String(value);
  }
  const number = Number(value);
  const isValid =
    type === "currency" ? Number.isInteger(number) : !Number.isNaN(number);
  if (!isValid) {
    throw new TypeError(`${String(value)} is not a valid ${type}`);
  }
  return number;
};
const valueOf = ({ locator, locatorType, valueType }: TagLocator): Value => {
  switch (locatorType) {
    case "css_selector": {
      return isText(isCallable(locator) ? null : locator)
        ? parseText(valueType, elementText(String(locator)))
        : undefined;
    }
    case "javascript": {
      return isCallable(locator) ? convert(valueType, locator()) : null;
    }
    default: {
      throw new Error(
        `No locator registered for tag locatorType: ${locatorType}`
      );
    }
  }
};

/** Read the values that a page definition finds in the document. */
export const readTags = (
  { log, signal }: Runtime,
  { tags = [] }: PageDefinition
) => {
  const values: Fields = {};
  for (const tag of tags) {
    // The function of a tag can end consent.
    if (signal.aborted) {
      break;
    }
    try {
      values[tag.apiName] = valueOf(tag);
    } catch (error) {
      log.warn("Page / Ignoring unparseable tag", String(error));
    }
  }
  return values;
};
