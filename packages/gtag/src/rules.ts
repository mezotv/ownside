import { isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { textOfValue } from "./values.js";

export type Operator =
  | "contains"
  | "ends with"
  | "equals"
  | "greater"
  | "greater or equal"
  | "less"
  | "less or equal"
  | "matches"
  | "starts with";

export interface Condition {
  /** A parameter name, or `event_name`. */
  field: string;
  ignoreCase?: boolean;
  /** Invert the result. */
  negate?: boolean;
  operator: Operator;
  value: string;
}
type Assignment = string | number | { field: string };

export interface CreatedEvent {
  conditions?: readonly Condition[];
  /** Start with the parameters of the source event. Off unless you set it. */
  copyParameters?: boolean;
  name: string;
  set?: Record<string, Assignment>;
  /** The name of the event that triggers this one. */
  source: string;
}
export interface ModifiedEvent {
  conditions?: readonly Condition[];
  /** A new event name. */
  name?: string;
  remove?: readonly string[];
  set?: Record<string, Assignment>;
  source: string;
}

type Compare = (left: string, right: string, ignoreCase: boolean) => boolean;
const numeric =
  (compare: (left: number, right: number) => boolean): Compare =>
  (left, right) =>
    left !== "" && compare(Number(left), Number(right));
const operators: Record<Operator, Compare> = {
  contains: (left, right) => left.includes(right),
  "ends with": (left, right) => left.endsWith(right),
  equals: (left, right) => left === right,
  greater: numeric((left, right) => left > right),
  "greater or equal": numeric((left, right) => left >= right),
  less: numeric((left, right) => left < right),
  "less or equal": numeric((left, right) => left <= right),
  matches: (left, right, ignoreCase) => {
    try {
      return new RegExp(right, ignoreCase ? "i" : "").test(left);
    } catch {
      return false;
    }
  },
  "starts with": (left, right) => left.startsWith(right),
};

type Read = (name: string) => Value;

const holds = (condition: Condition, name: string, read: Read) => {
  const {
    field,
    ignoreCase = false,
    negate = false,
    operator,
    value,
  } = condition;
  const found = field === "event_name" ? name : read(field);
  const left = isPresent(found) ? textOfValue(found) : "";
  // Lower case would change the meaning of a pattern: \D is not \d.
  const folds = ignoreCase && operator !== "matches";
  const fold = (text: string) => (folds ? text.toLowerCase() : text);
  return operators[operator](fold(left), fold(value), ignoreCase) !== negate;
};

export const applies = (
  { conditions = [], source }: Pick<CreatedEvent, "conditions" | "source">,
  name: string,
  read: Read
) =>
  source === name &&
  conditions.every((condition) => holds(condition, name, read));

const isReference = (value: Assignment): value is { field: string } =>
  Object(value) === value;

/** Parameters that a rule sets, either fixed or copied from another parameter. */
export const assigned = (
  assignments: Record<string, Assignment> | undefined,
  read: Read
): Fields =>
  Object.fromEntries(
    Object.entries(assignments ?? {}).map(([name, value]): [string, Value] => [
      name,
      isReference(value) ? read(value.field) : value,
    ])
  );
