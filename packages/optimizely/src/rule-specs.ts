import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { alias, anyField } from "./rules.js";
import type { Expression, FieldPath, Rule } from "./rules.js";
import { specProblems } from "./spec-problems.js";

const day = 86_400_000;
const time: FieldPath = ["t"];
const counted: FieldPath = [alias("count", anyField)];
const countEvents = { args: [{ field: anyField }], op: "count" };

const symbols = new Map([
  ["<", "lt"],
  ["<=", "lte"],
  ["=", "eq"],
  ["==", "eq"],
  [">", "gt"],
  [">=", "gte"],
]);
const operatorOf = (comparator: Value) => {
  const text = String(comparator || "").trim();
  return symbols.get(text) ?? text;
};
const compare = (
  comparator: Value,
  field: FieldPath,
  value: Value
): Expression => {
  const operator = operatorOf(comparator);
  return operator === "exists"
    ? { args: [{ field }], op: operator }
    : { args: [{ field }, { value }], op: operator };
};
const compareAge = (comparator: Value, days: number): Expression => ({
  args: [
    { args: [{ eval: "now" }, { field: time }], op: "-" },
    { value: days * day },
  ],
  op: operatorOf(comparator),
});

const eventFields = new Set(["n", "t", "y", "c", "r", "s", "si", "o"]);
/** Names that are not event fields refer to event tags. */
const fieldOf = (name: Value, source: Value): FieldPath => {
  if (Array.isArray(name)) {
    return name.map(String);
  }
  const text = String(name);
  const isTag = (!source || source === "events") && !eventFields.has(text);
  return isTag ? ["o", text] : [text];
};

const pickRule = (pick: Fields, where: Expression, source: Value): Rule => {
  const limit = isNumber(pick["count"]) && pick["count"];
  const rule: Rule = { where, ...(limit ? { limit } : undefined) };
  if (pick["modifier"] !== "most_frequent") {
    return { ...rule, orderBy: [{ direction: "DESC", field: time }] };
  }
  const field = fieldOf(pick["name"], source);
  return {
    ...rule,
    aggregate: [countEvents],
    groupBy: [{ field }],
    orderBy: [{ direction: "DESC", field: counted }],
    select: [{ field: [field.join(".")] }],
  };
};
const ranking = (modifier: Value) => {
  if (modifier === "most_frequent") {
    return { aggregate: countEvents, column: counted };
  }
  return modifier === "most_recent"
    ? {
        aggregate: { args: [{ field: time }], op: "max" },
        column: [alias("max", time)],
      }
    : undefined;
};
const timeCondition = (range: Fields): Expression | undefined => {
  if (range["type"] === "last_days") {
    return compareAge("lte", Number(range["days"]));
  }
  if (range["type"] === "range") {
    const value = [range["start"] || 0, range["stop"] || Date.now()];
    return { args: [{ field: time }, { value }], op: "between" };
  }
  return undefined;
};

/** Build the rules of an audience condition. Every rule must find something. */
export const audienceRules = (spec: Fields): Rule[] => {
  const { source } = spec;
  const action = fieldsOf(spec["action"]);
  const filters = listOf(spec["filters"]).map(fieldsOf);
  if (!spec["action"] && !filters.length) {
    throw new Error(
      `Audience spec must have an "action" field or at least one "filter" ${JSON.stringify(spec)}`
    );
  }
  const conditions: Expression[] = [];
  const where: Expression = { args: conditions, op: "and" };
  if (spec["action"]) {
    conditions.push(compare("eq", ["n"], action["value"]));
    if (action["type"]) {
      conditions.push(compare("eq", ["y"], action["type"]));
    }
  }
  const recent = timeCondition(fieldsOf(spec["time"]));
  if (recent) {
    conditions.push(recent);
  }
  const rules: Rule[] = [];
  const { count } = spec;
  if (isFields(count)) {
    rules.push({
      from: { aggregate: [countEvents], select: [{ field: counted }], where },
      where: compare(count["comparator"], ["0"], count["value"]),
    });
  }
  for (const { comparator, modifier, name, value } of filters) {
    const field = fieldOf(name, source);
    const ranked = ranking(modifier);
    if (ranked) {
      rules.push({
        from: {
          aggregate: [ranked.aggregate],
          groupBy: [{ field }],
          limit: 1,
          orderBy: [{ direction: "DESC", field: ranked.column }],
          select: [{ field: [field.join(".")] }],
          where,
        },
        where: compare(comparator, ["0"], value),
      });
    } else {
      conditions.push(compare(comparator, field, value));
    }
  }
  if (isFields(spec["pick"])) {
    if (rules.length) {
      throw new Error(
        `A "pick" clause must not be specified with "count" or "most_recent", "most_frequent" modifiers${JSON.stringify(spec)}`
      );
    }
    return [pickRule(spec["pick"], where, source)];
  }
  return rules.length ? rules : [{ where }];
};

const columns = new Map([
  ["category", "c"],
  ["name", "n"],
  ["revenue", "r"],
  ["tags", "o"],
  ["time", "t"],
  ["type", "y"],
]);
const columnOf = (value: Value): FieldPath => {
  const [first = "", ...rest] = listOf(value).map(String);
  return first === "tags" && rest[0] === "revenue"
    ? ["r"]
    : [columns.get(first) ?? first, ...rest];
};
const filterOf = (filter: Fields) => {
  const { comparator, field, value } = filter;
  return listOf(field)[0] === "age"
    ? compareAge(comparator || "eq", Number(value) / day)
    : compare(comparator || "eq", columnOf(field), value);
};
const orderOf = (sort: Fields) => {
  const ascending = sort["direction"] === "ascending";
  // An event ages as its time decreases.
  const isAge = listOf(sort["field"])[0] === "age";
  return { direction: ascending === isAge ? "DESC" : "ASC", field: time };
};

/** Build a query in the format of version 0.2, which `behavior.query` takes. */
export const queryRule = (spec: Value): Rule => {
  const problems = specProblems(spec);
  if (problems.length) {
    throw new Error(problems.join("\n"));
  }
  const query = fieldsOf(spec);
  const reduce = fieldsOf(query["reduce"]);
  const { aggregator } = reduce;
  const where: Expression = {
    args: listOf(query["filter"]).map((item) => filterOf(fieldsOf(item))),
    op: "and",
  };
  if (aggregator === "count") {
    return { aggregate: [countEvents], select: [{ field: counted }], where };
  }
  const sorts = listOf(query["sort"]).map(fieldsOf);
  const byFrequency = sorts.find(
    ({ field }) => listOf(field)[0] === "frequency"
  );
  const rule: Rule = { where };
  if (sorts.length && !byFrequency) {
    rule.orderBy = sorts.map(orderOf);
  }
  if (isFields(query["pick"])) {
    const field = columnOf(query["pick"]["field"]);
    if (isText(aggregator) && aggregator !== "nth") {
      return {
        ...rule,
        aggregate: [{ args: [{ field }], op: aggregator }],
        select: [{ field: [alias(aggregator, field)] }],
      };
    }
    rule.select = [{ field }];
    if (byFrequency) {
      const { direction } = byFrequency;
      rule.aggregate = [countEvents];
      rule.groupBy = [{ field }];
      rule.orderBy = [
        {
          direction: direction === "ascending" ? "ASC" : "DESC",
          field: counted,
        },
      ];
      rule.select = [{ field: [field.join(".")] }];
    }
  }
  return aggregator === "nth"
    ? { ...rule, limit: 1, offset: Number(reduce["n"]) }
    : rule;
};
