import { memberOf } from "@ownside/core/forms";
import type { Value } from "@ownside/core/values";
import { fieldsOf, isText, listOf } from "@ownside/core/values";

import type { Guide } from "./guide-types.js";
import { leadingNumber } from "./lengths.js";
import { at } from "./paths.js";

const patternOf = (rule: string) => {
  try {
    // Rules of the server can use escapes that the u flag rejects.
    // oxlint-disable-next-line require-unicode-regexp -- The u flag would reject them.
    return new RegExp(rule);
  } catch {
    // A rule that the browser cannot read matches nothing.
  }
};
/** Whether an address fits one rule of a page. Without a rule every address does. */
export const matchesPage = (rule: Value, address: string): boolean => {
  if (Array.isArray(rule)) {
    return (
      rule.length === 0 ||
      rule.some((item) => Boolean(item) && matchesPage(item, address))
    );
  }
  return !isText(rule) || !rule || (patternOf(rule)?.test(address) ?? false);
};
const isMobile = () =>
  /android|blackberry|iemobile|ip(?:ad|hone|od)|opera mini|webos/iu.test(
    navigator.userAgent
  );
export const allowsDevice = (guide: Guide) =>
  isMobile()
    ? at(guide.attributes, "device.mobile") === true
    : at(guide.attributes, "device.desktop") !== false;

const compare = (text: string, rule: Value) => {
  const { dataType, matchType, matchValue } = fieldsOf(rule);
  if (dataType === "number") {
    const own = leadingNumber(
      /(?:[-+]|(?<!,))[\d,]*\.?\d+/u.exec(text)?.[0].replaceAll(",", "") ?? ""
    );
    const wanted = leadingNumber(String(matchValue));
    if (Number.isNaN(own) || Number.isNaN(wanted)) {
      return false;
    }
    switch (matchType) {
      case "equal": {
        return own === wanted;
      }
      case "notEqual": {
        return own !== wanted;
      }
      case "greaterThan": {
        return own > wanted;
      }
      case "lessThan": {
        return own < wanted;
      }
      default: {
        return (
          String(own).includes(String(wanted)) === (matchType === "contains")
        );
      }
    }
  }
  const own = text.toLowerCase();
  const wanted = String(matchValue ?? "").toLowerCase();
  switch (matchType) {
    case "equal": {
      return own === wanted;
    }
    case "notEqual": {
      return own !== wanted;
    }
    case "contains": {
      return own.includes(wanted);
    }
    case "notContains": {
      return !own.includes(wanted);
    }
    case "greaterThan": {
      return own > wanted;
    }
    default: {
      return matchType === "lessThan" && own < wanted;
    }
  }
};
/** Whether an element says what the rules of a step ask for. */
export const matchesContent = (element: Element, rules: Value) => {
  const text = (memberOf(element, "textContent") ?? "").trim().toLowerCase();
  const value =
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
      ? element.value
      : "";
  return listOf(rules).every((rule) => compare(text || value, rule));
};
