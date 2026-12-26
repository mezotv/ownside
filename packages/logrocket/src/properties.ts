import { isBoolean, isNumeric, isPrimitive, isString, tagOf } from "./items.js";
import type { Item, Items } from "./items.js";

const longestName = 100;
const kinds = ["boolean", "number", "string"];
const kindOf = (value: Item) => {
  if (value === null) {
    return "null";
  }
  if (isPrimitive(value)) {
    return tagOf(value).toLowerCase();
  }
  return tagOf(value).endsWith("Function") ? "function" : "object";
};

export type EventProperty =
  | boolean
  | number
  | string
  | readonly boolean[]
  | readonly number[]
  | readonly string[];
export type EventProperties = Readonly<Record<string, EventProperty>>;

const findProblem = (name: string, value: Item) => {
  const values = Array.isArray(value) ? value : [value];
  const kind = kindOf(values[0]);
  if (name.length > longestName) {
    return `Property name ${name} is over max length of ${longestName}`;
  }
  if (name === "revenue" && kind !== "number") {
    return `Ignored reserved property revenue with unexpected type ${kind}. Expected type number`;
  }
  if (values.length === 0) {
    return `Ignored empty array at property ${name}`;
  }
  if (!kinds.includes(kind)) {
    const suffix = Array.isArray(value) ? "[]" : "";
    return `Ignored unsupported type (${kind === "null" && suffix ? "object" : kind}${suffix}) at property ${name}. Expected one of: ${kinds.join(",")},${kinds.map((known) => `${known}[]`).join(",")}`;
  }
  return values.every((entry) => kindOf(entry) === kind)
    ? undefined
    : `Ignored mixed type array at property ${name}`;
};
const toVariant = (value: Item): Items => {
  const values = Array.isArray(value) ? value : [value];
  if (values.every(isNumeric)) {
    return { doubleVal: values };
  }
  return values.every(isBoolean)
    ? { boolVal: values }
    : { stringVal: values.filter(isString) };
};

/** Turn event properties into typed values, up to the number that a session has left. */
export const readProperties = (properties: Items, limit: number) => {
  const accepted: Items = {};
  const ignored: string[] = [];
  const problems: string[] = [];
  let count = 0;
  for (const [name, value] of Object.entries(properties)) {
    const problem = findProblem(name, value);
    if (problem !== undefined) {
      problems.push(problem);
    } else if (count === limit) {
      ignored.push(name);
    } else {
      count += 1;
      accepted[name] = toVariant(value);
    }
  }
  return { accepted, count, ignored, problems };
};
