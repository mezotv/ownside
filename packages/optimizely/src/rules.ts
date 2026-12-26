import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export type FieldPath = string[];
export type Expression =
  | { args?: Expression[]; op: string }
  | { eval: string }
  | { field: FieldPath }
  | { value: Value };
interface Aggregate {
  args?: { field: FieldPath }[];
  op: string;
}
export interface Rule {
  aggregate?: Aggregate[];
  from?: Rule;
  groupBy?: { field: FieldPath }[];
  having?: Expression;
  limit?: number;
  offset?: number;
  orderBy?: { direction?: string; field: FieldPath }[];
  select?: { field: FieldPath }[];
  where?: Expression;
}

export const anyField = ["*"];
/** The column that holds an aggregate, such as `_count_*`. */
export const alias = (operator: string, field: FieldPath) =>
  `_${operator}_${field.join(".")}`;

const read = (record: Fields, path: FieldPath): Value => {
  let value: Value = record;
  for (const key of path) {
    if (!isFields(value) || !Object.hasOwn(value, key)) {
      return undefined;
    }
    value = value[key];
  }
  return value;
};
const fold = (value: Value) =>
  isText(value) ? value.trim().toLowerCase() : value;
const amount = (value: Value) => Number(value || 0);
/** Order two values as the comparison operators of the language do. */
const compare = (left: Value, right: Value) => {
  if (left === undefined || right === undefined) {
    return Number.NaN;
  }
  if (isText(left) && isText(right)) {
    return Number(left > right) - Number(left < right);
  }
  return Number(left) - Number(right);
};
const missing = (value: Value) => value === null || value === undefined;
const loose = (left: Value, right: Value) => {
  if (left === right) {
    return true;
  }
  if (missing(left) || missing(right)) {
    return missing(left) && missing(right);
  }
  return isFields(left) || isFields(right)
    ? false
    : String(left) === String(right) || Number(left) === Number(right);
};
const matches = (value: Value, pattern: Value) => {
  const [source, flags] = Array.isArray(pattern)
    ? [String(pattern[0] || ""), String(pattern[1] || "")]
    : [String(pattern), "i"];
  try {
    return new RegExp(source, flags).test(String(value));
  } catch {
    return false;
  }
};

type Operator = (args: Value[]) => Value;
const predicates = new Map<string, Operator>([
  ["and", (args) => args.every(Boolean)],
  [
    "between",
    ([value, range]) => {
      const [low, high] = Array.isArray(range) ? range : [];
      return compare(low, value) <= 0 && compare(value, high) <= 0;
    },
  ],
  [
    "contains",
    ([value, part]) => {
      const wanted = isText(part) ? part.toLowerCase() : part;
      return Array.isArray(value)
        ? value.includes(wanted)
        : String(value || "")
            .toLowerCase()
            .includes(String(wanted));
    },
  ],
  ["eq", ([left, right]) => loose(fold(left), fold(right))],
  ["exists", ([value]) => value !== undefined],
  ["gt", ([left, right]) => compare(left, right) > 0],
  ["gte", ([left, right]) => compare(left, right) >= 0],
  [
    "in",
    ([value, list]) =>
      Array.isArray(list) && list.map(fold).includes(fold(value)),
  ],
  ["is", ([left, right]) => left === right],
  ["lt", ([left, right]) => compare(left, right) < 0],
  ["lte", ([left, right]) => compare(left, right) <= 0],
  ["not", ([value]) => !value],
  ["or", (args) => args.some(Boolean)],
  ["regex", ([value, pattern]) => matches(value, pattern)],
]);
const arithmetic = new Map<string, Operator>([
  ["%", ([left, right]) => amount(left) % (amount(right) || 1)],
  ["+", ([left, right]) => amount(left) + amount(right)],
  ["-", ([left, right]) => amount(left) - amount(right)],
  ["/", ([left, right]) => amount(left) / (amount(right) || 1)],
]);

const column = (records: Fields[], path: FieldPath, fallback: number) =>
  records.map((record) => Number(read(record, path) ?? fallback));
const total = (values: number[]) => {
  let sum = 0;
  for (const value of values) {
    sum += value;
  }
  return sum;
};
type Reducer = (records: Fields[], path: FieldPath) => number;
const aggregates = new Map<string, Reducer>([
  [
    "avg",
    (records, path) =>
      records.length ? total(column(records, path, 0)) / records.length : 0,
  ],
  ["count", (records) => records.length],
  ["max", (records, path) => Math.max(...column(records, path, -Infinity))],
  ["min", (records, path) => Math.min(...column(records, path, Infinity))],
  ["sum", (records, path) => total(column(records, path, 0))],
]);

const evaluate = (record: Fields, expression: Expression): Value => {
  if ("value" in expression) {
    return expression.value;
  }
  if ("field" in expression) {
    return read(record, expression.field);
  }
  if ("eval" in expression) {
    return expression.eval === "now" ? Date.now() : undefined;
  }
  const operator =
    predicates.get(expression.op) ?? arithmetic.get(expression.op);
  const args = expression.args ?? [];
  return operator?.(args.map((item) => evaluate(record, item)));
};

/** Accept `["and", ...]` lists, and turn aggregates into their columns. */
const normalize = (
  expression: Expression | Value[],
  found: Map<string, Aggregate> | null
): Expression => {
  if (Array.isArray(expression)) {
    const [operator, ...rest] = expression;
    const args = rest.map((item) => {
      const nested = new Object(item);
      // SAFETY: Older rules nest expressions as lists after their operator.
      return nested as Expression;
    });
    return normalize({ args, op: String(operator) }, found);
  }
  if (!("op" in expression)) {
    return expression;
  }
  const { args = [], op: operator } = expression;
  if (found && aggregates.has(operator)) {
    const [first] = args;
    const field = first && "field" in first ? first.field : anyField;
    const name = alias(operator, field);
    found.set(name, { args: [{ field }], op: operator });
    return { field: [name] };
  }
  return { args: args.map((item) => normalize(item, found)), op: operator };
};
const prepare = (rule: Rule): Rule => {
  const found = new Map<string, Aggregate>();
  const prepared = { ...rule };
  if (rule.where) {
    prepared.where = normalize(rule.where, null);
  }
  if (rule.having) {
    prepared.having = normalize(rule.having, found);
  }
  if (rule.aggregate || found.size) {
    prepared.aggregate = [...(rule.aggregate ?? []), ...found.values()];
  }
  if (rule.from) {
    prepared.from = prepare(rule.from);
  }
  return prepared;
};

const operatorOf = (expression: Expression) =>
  "op" in expression ? expression.op : undefined;
const invalidCount = (count: number | undefined) =>
  count !== undefined &&
  (!isNumber(count) || count < 0 || !Number.isInteger(count));
const problems = (rule: Rule, depth = 0): string[] => {
  const list: string[] = [];
  const check = (expression: Expression, clause: string) => {
    const operator = operatorOf(expression);
    if (!operator) {
      list.push(`Missing ${clause} clause operator`);
    } else if (!predicates.has(operator)) {
      list.push(`Non-boolean ${clause} clause operator`);
    }
  };
  if (rule.where) {
    check(rule.where, "WHERE");
  } else {
    list.push("Missing WHERE clause");
  }
  if (rule.having) {
    check(rule.having, "HAVING");
  }
  if (rule.groupBy && !rule.aggregate) {
    list.push("No AGGREGATE clause specified with GROUP_BY clause");
  }
  if (rule.select && !Array.isArray(rule.select)) {
    list.push("SELECT clause must be an array");
  }
  if (invalidCount(rule.offset)) {
    list.push("OFFSET must be a non-negative integer");
  }
  if (invalidCount(rule.limit)) {
    list.push("LIMIT must be a non-negative integer");
  }
  const own = depth ? list.map((text) => `Sub-rule ${depth}: ${text}`) : list;
  return rule.from ? [...own, ...problems(rule.from, depth + 1)] : own;
};

const group = (records: Fields[], rule: Rule) => {
  const fields = rule.groupBy ?? [];
  const groups = new Map<string, { key: Fields; members: Fields[] }>();
  if (fields.length) {
    for (const record of records) {
      const key = Object.fromEntries(
        fields.map(({ field }) => [field.join("."), read(record, field)])
      );
      const id = JSON.stringify(key);
      const entry = groups.get(id) ?? { key, members: [] };
      entry.members.push(record);
      groups.set(id, entry);
    }
  } else {
    groups.set("*", { key: {}, members: records });
  }
  return [...groups.values()].map(({ key, members }) => {
    const row = { ...key };
    for (const { args, op: operator } of rule.aggregate ?? []) {
      const field = args?.[0]?.field ?? anyField;
      const reduce = aggregates.get(operator);
      if (reduce) {
        row[alias(operator, field)] = reduce(members, field);
      }
    }
    return row;
  });
};
const order = (records: Fields[], keys: NonNullable<Rule["orderBy"]>) =>
  records.toSorted((first, second) => {
    for (const { direction = "ASC", field } of keys) {
      const difference = compare(
        read(first, field) ?? 0,
        read(second, field) ?? 0
      );
      if (difference) {
        return direction === "ASC" ? difference : -difference;
      }
    }
    return 0;
  });

export type Row = Fields | Value[];
/** Selected rows are lists. An outer rule reads them by position. */
const asRecord = (row: Row): Fields =>
  Array.isArray(row) ? Object.fromEntries(row.entries()) : fieldsOf(row);
const run = (rule: Rule, input: Fields[]): Row[] => {
  let records = rule.from ? run(rule.from, input).map(asRecord) : input;
  const { having, limit, offset = 0, orderBy, select, where } = rule;
  if (where) {
    records = records.filter((record) => evaluate(record, where));
  }
  if (rule.aggregate) {
    records = group(records, rule);
  }
  if (having) {
    records = records.filter((record) => evaluate(record, having));
  }
  if (orderBy?.length) {
    records = order(records, orderBy);
  }
  records = records.slice(
    offset,
    limit === undefined ? undefined : offset + limit
  );
  return select
    ? records.map((record) => select.map((item) => evaluate(record, item)))
    : records;
};
export const execute = (rule: Rule, records: Fields[]) => {
  const prepared = prepare(rule);
  const found = problems(prepared);
  if (found.length) {
    throw new Error(
      `Rule ${JSON.stringify(prepared)} has violations: ${found.join("\n")}`
    );
  }
  return run(prepared, records);
};
/** Whether a rule finds anything. An invalid rule does not. */
export const isSatisfied = (rule: Rule, records: Fields[]) => {
  try {
    return execute(rule, records).length > 0;
  } catch {
    return false;
  }
};
