import { isNumber, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const semantic =
  /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*))*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/iu;
const longest = 256;

const compareWith = (difference: number, symbol: Value) => {
  switch (symbol) {
    case "===": {
      return difference === 0;
    }
    case "!==": {
      return difference !== 0;
    }
    case "<": {
      return difference < 0;
    }
    case "<=": {
      return difference <= 0;
    }
    case ">": {
      return difference > 0;
    }
    case ">=": {
      return difference >= 0;
    }
    default: {
      return false;
    }
  }
};

/** Accept short forms such as "v1.2" by adding zeros. */
const complete = (text: string) => {
  const version = text.trim().replace(/^v/iu, "");
  const end = version.search(/[-+]/u);
  const core = end === -1 ? version : version.slice(0, end);
  const parts = core.split(".");
  while (parts.length < 3) {
    parts.push("0");
  }
  return parts.join(".") + (end === -1 ? "" : version.slice(end));
};
const order = (left: string, right: string) => {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
};
const compareNumbers = (left: string, right: string) =>
  left.length - right.length || order(left, right);
const compareParts = (left: string, right: string) => {
  const leftNumber = /^\d+$/u.test(left);
  const rightNumber = /^\d+$/u.test(right);
  if (leftNumber && rightNumber) {
    return compareNumbers(left, right);
  }
  if (leftNumber !== rightNumber) {
    return leftNumber ? -1 : 1;
  }
  return order(left, right);
};
const split = (version: string) => {
  const [bare = ""] = version.split("+");
  const dash = bare.indexOf("-");
  return dash === -1
    ? { core: bare.split("."), labels: [] }
    : {
        core: bare.slice(0, dash).split("."),
        labels: bare.slice(dash + 1).split("."),
      };
};
const compareVersions = (left: string, right: string) => {
  const first = split(left);
  const second = split(right);
  for (const [index, part] of first.core.entries()) {
    const difference = compareNumbers(part, second.core[index] ?? "");
    if (difference) {
      return difference;
    }
  }
  if (!first.labels.length || !second.labels.length) {
    return second.labels.length - first.labels.length;
  }
  for (const [index, label] of first.labels.entries()) {
    const other = second.labels[index];
    if (other === undefined) {
      break;
    }
    const difference = compareParts(label, other);
    if (difference) {
      return difference;
    }
  }
  return first.labels.length - second.labels.length;
};

/** Compare two semantic versions. Anything else is false. */
export const semverCompare = (values: Value[]) => {
  const [actual, symbol, target] = values;
  if (
    values.length !== 3 ||
    !isText(actual) ||
    !isText(target) ||
    actual.length > longest ||
    target.length > longest
  ) {
    return false;
  }
  const left = complete(actual);
  const right = complete(target);
  return (
    semantic.test(left) &&
    semantic.test(right) &&
    compareWith(compareVersions(left, right), symbol)
  );
};

const timestamp =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
const parseTime = (value: Value) => {
  const text = isText(value) ? value.trim().toUpperCase() : "";
  const [, year, month, day, hour] = (timestamp.exec(text) ?? []).map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    hour > 23
  ) {
    return;
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  const time = Date.parse(text);
  if (
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    Number.isNaN(time)
  ) {
    return;
  }
  return Math.floor(time / 1000);
};
/** Compare an ISO time with a timestamp in milliseconds, at a precision of one second. */
export const datetimeCompare = (values: Value[]) => {
  const [actual, symbol, target] = values;
  const time = parseTime(actual);
  if (
    values.length !== 3 ||
    time === undefined ||
    !isNumber(target) ||
    !Number.isFinite(target) ||
    Math.abs(target) >= 2 ** 63
  ) {
    return false;
  }
  return compareWith(time - Math.trunc(target / 1000), symbol);
};
