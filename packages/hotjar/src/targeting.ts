import type { Value } from "@ownside/core/values";
import { isFlag, isPresent, isText } from "@ownside/core/values";

import type { TargetingRule } from "./settings.js";
import type { Signals } from "./signals.js";

export type Device = "desktop" | "phone" | "tablet" | "tv";

const day = 24 * 60 * 60 * 1000;

/** Guess the kind of device from the user agent. */
export const deviceType = ({ userAgent } = navigator): Device => {
  const names = (pattern: RegExp) => pattern.test(userAgent);
  if (names(/TV|boxee|Roku|DLNADOC|CE-HTML|Xbox|PLAYSTATION.3|Wii/u)) {
    return "tv";
  }
  if (
    names(/iPad|tablet|Kindle|Silk/iu) ||
    (names(/Android/iu) && !names(/mobi/iu))
  ) {
    return "tablet";
  }
  if (names(/mobi|Fennec|iPhone|iPod|Opera Mini/iu)) {
    return "phone";
  }
  return names(/Windows|Macintosh|X11|CrOS|Linux/iu) ? "desktop" : "phone";
};

const simplify = (url: string) =>
  url
    .toLowerCase()
    .replace(/[#?].*$/su, "")
    .replace(/^https?:\/\/(?:www\.)?/u, "")
    .replace(/\/$/u, "");

const isNumeric = (value: Value) =>
  value !== "" && !isFlag(value) && !Number.isNaN(Number(value));
/** Read a date. Plain numbers do not count, because Hotjar treats them as text. */
const readDate = (value: Value) => {
  const text = String(value);
  if (!text || text === String(Math.trunc(Number(text)))) {
    return;
  }
  const time = new Date(text).valueOf();
  return Number.isNaN(time) ? undefined : time;
};
const dayOf = (time: number) => new Date(time).toDateString();

const compareText = (rule: TargetingRule, value: Value) => {
  const ignoreCase = rule.rule_type === "string";
  const fold = (text: string) => (ignoreCase ? text.toLowerCase() : text);
  const text = fold(String(value));
  const pattern = fold(String(rule.pattern));
  switch (rule.match_operation) {
    case "contains": {
      return text.includes(pattern);
    }
    case "ends_with": {
      return text.endsWith(pattern);
    }
    case "simple": {
      return simplify(String(value)) === simplify(String(rule.pattern));
    }
    case "starts_with": {
      return text.startsWith(pattern);
    }
    case "regex": {
      try {
        // Hotjar checks patterns when a site saves them, without the unicode flag.
        // oxlint-disable-next-line require-unicode-regexp
        return new RegExp(String(rule.pattern)).test(String(value));
      } catch {
        return false;
      }
    }
    default: {
      return false;
    }
  }
};
const compareDate = (rule: TargetingRule, value: Value) => {
  const time = readDate(value);
  const pattern = Number(rule.pattern);
  if (time === undefined) {
    return false;
  }
  const today = new Date();
  today.setDate(today.getDate() - pattern);
  switch (rule.match_operation) {
    case "exact_date": {
      return dayOf(time) === dayOf(pattern * 1000);
    }
    case "exact_days_ago": {
      return dayOf(time) === today.toDateString();
    }
    case "less_than_days_ago": {
      return pattern === 0
        ? dayOf(time) === today.toDateString()
        : time >= Date.now() - day * pattern;
    }
    default: {
      return time <= Date.now() - day * (pattern + 1);
    }
  }
};
const compareNumber = (rule: TargetingRule, value: Value) => {
  const number =
    rule.rule_type === "date"
      ? Math.round(new Date(String(value)).valueOf() / 1000)
      : value;
  if (!isNumeric(number) || !isNumeric(rule.pattern)) {
    return;
  }
  const difference = Number(number) - Number(rule.pattern);
  return rule.match_operation === "less_than" ? difference < 0 : difference > 0;
};
const isExact = ({ pattern, rule_type: type }: TargetingRule, value: Value) => {
  switch (type) {
    case "boolean": {
      return value === (String(pattern) === "true");
    }
    case "number": {
      return isPresent(value) && Number(value) === Number(pattern);
    }
    case "string": {
      return (
        isText(value) && value.toLowerCase() === String(pattern).toLowerCase()
      );
    }
    default: {
      return value === pattern;
    }
  }
};

const compare = (rule: TargetingRule, value: Value) => {
  switch (rule.match_operation) {
    case "exact": {
      return isExact(rule, value);
    }
    case "unknown": {
      return (
        value !== 0 &&
        value !== false &&
        !(isText(value) ? value.trim() : value)
      );
    }
    case "greater_than":
    case "less_than": {
      return isPresent(value) && isPresent(rule.pattern)
        ? compareNumber(rule, value)
        : false;
    }
    default: {
      if (!isPresent(value) || !isPresent(rule.pattern)) {
        return false;
      }
      return /_date$|_days_ago$/u.test(rule.match_operation)
        ? compareDate(rule, value)
        : compareText(rule, value);
    }
  }
};
/** Compare one rule. Values that cannot be compared never match, even in a negated rule. */
const matches = (rule: TargetingRule, value: Value) => {
  const typed = { ...rule, rule_type: rule.rule_type ?? rule.component };
  const result = compare(typed, value);
  return result !== undefined && rule.component !== "url" && rule.negate
    ? !result
    : (result ?? false);
};

/** A URL has to match one rule and none of the negated ones. */
export const matchUrl = (rules: readonly TargetingRule[], url: string) =>
  rules.some((rule) => !rule.negate && matches(rule, url)) &&
  !rules.some((rule) => rule.negate && matches(rule, url));

const matchDevice = (rules: readonly TargetingRule[]) =>
  rules.length === 0 ||
  rules.length === 3 ||
  rules.some((rule) => matches(rule, deviceType()));

export interface Target {
  /** Whether all attribute rules must match or one is enough. */
  logic?: "and" | "or" | undefined;
  rules: readonly TargetingRule[];
}

/** Decide whether the page and the visitor match a set of rules, now or later. */
export const createTargeting = (
  signals: Signals,
  attribute: (name: string | undefined) => Value
) => {
  let waitingFor = "";
  let waiting: (() => void)[] = [];
  const matchesVisitor = (rule: TargetingRule) =>
    matches(rule, attribute(rule.name));
  const stop = () => {
    for (const cancel of waiting) {
      cancel();
    }
    waiting = [];
  };
  return {
    /** Call `onMatch` at once, and again whenever a trigger or attribute completes the match. */
    match(
      { logic = "and", rules }: Target,
      url: string,
      onMatch: (later: boolean) => void
    ) {
      if (url !== waitingFor) {
        stop();
        waitingFor = url;
      }
      const of = (component: string) =>
        rules.filter((rule) => rule.component === component);
      if (!matchDevice(of("device"))) {
        return;
      }
      const attributes = of("attribute");
      const knowsVisitor = () =>
        attributes.length === 0 ||
        (logic === "or"
          ? attributes.some(matchesVisitor)
          : attributes.every(matchesVisitor));
      const onSignal = (allowed: boolean) => () => {
        if (allowed && knowsVisitor()) {
          onMatch(true);
        }
      };
      for (const { pattern } of of("trigger")) {
        waiting.push(
          signals.listen(`trigger:${String(pattern)}`, onSignal(true))
        );
      }
      const here = matchUrl(of("url"), url);
      if (knowsVisitor()) {
        if (here) {
          onMatch(false);
        }
      } else {
        waiting.push(signals.listen("user-attributes-set", onSignal(here)));
      }
    },
    stop,
  };
};
export type Targeting = ReturnType<typeof createTargeting>;
