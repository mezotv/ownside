import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Purpose = "filter" | "pick" | "sort";

// JSON omits undefined, which these messages have to name.
const show = (value: Value) => JSON.stringify(value) || String(value);

const fieldNames = {
  filter: {
    known: ["name", "time", "type", "category", "tags", "age"],
    unsupported: ["frequency"],
  },
  pick: {
    known: ["name", "time", "type", "category", "tags"],
    unsupported: ["age", "frequency"],
  },
  sort: {
    known: ["time", "age", "frequency"],
    unsupported: ["name", "type", "category", "tags"],
  },
} satisfies Record<Purpose, { known: string[]; unsupported: string[] }>;

const fieldProblem = (field: Value, purpose: Purpose) => {
  const label = `field ${show(field)}`;
  if (!Array.isArray(field) || !field.every(isText)) {
    return `${label} is not an array of strings`;
  }
  const [first = ""] = field;
  const isTag = first === "tags";
  if (field.length > (isTag ? 2 : 1)) {
    return `${label} includes too many strings`;
  }
  if (isTag && field.length < 2) {
    return `${label} does not specify an exact tag`;
  }
  if (!field.length) {
    return `${label} does not specify a top-level field`;
  }
  const { known, unsupported } = fieldNames[purpose];
  if (unsupported.includes(first)) {
    return `${label} is not supported here`;
  }
  return known.includes(first) ? undefined : `${label} is unknown`;
};

const isRange = (value: Value) => {
  const [low, high] = listOf(value);
  return (
    listOf(value).length === 2 && isNumber(low) && isNumber(high) && low <= high
  );
};
const isPattern = (value: Value) =>
  isText(value) || (listOf(value).length === 2 && listOf(value).every(isText));
interface Demand {
  accepts: (value: Value) => boolean;
  text: string;
}
const numeric: Demand = { accepts: isNumber, text: "a number" };
const demands = new Map<string, Demand | null>([
  ["between", { accepts: isRange, text: "a pair of increasing numbers" }],
  ["contains", null],
  ["eq", null],
  ["exists", { accepts: (value) => value === undefined, text: "undefined" }],
  ["gt", numeric],
  ["gte", numeric],
  ["in", { accepts: (value) => Array.isArray(value), text: "an array" }],
  ["is", null],
  ["lt", numeric],
  ["lte", numeric],
  [
    "regex",
    {
      accepts: isPattern,
      text: "a pattern string or a [pattern string, flags string] array",
    },
  ],
]);
const comparatorProblem = (comparator: Value, value: Value) => {
  if (comparator === undefined) {
    return;
  }
  const label = `comparator ${show(comparator)}`;
  if (!isText(comparator)) {
    return `${label} is not a string`;
  }
  const demand = demands.get(comparator);
  if (demand === undefined) {
    return `${label} is unknown`;
  }
  return !demand || demand.accepts(value)
    ? undefined
    : `value ${show(value)} is not ${demand.text} (mandated by ${label})`;
};

const filterProblems = (filter: Value) => {
  if (!filter) {
    return [];
  }
  if (!Array.isArray(filter)) {
    return ["filter: not an array"];
  }
  return filter
    .map(fieldsOf)
    .flatMap(({ comparator, field, value }, index) =>
      [fieldProblem(field, "filter"), comparatorProblem(comparator, value)]
        .filter(isPresent)
        .map((text) => `filter[${index}]: ${text}`)
    );
};
const directionProblem = (direction: Value) =>
  direction === "ascending" || direction === "descending"
    ? undefined
    : `direction ${show(direction)} is not "ascending" or "descending"`;
const sortProblems = ({ pick, reduce, sort }: Fields) => {
  if (!sort) {
    return [];
  }
  const problems: string[] = [];
  const { aggregator } = fieldsOf(reduce);
  if (aggregator && aggregator !== "nth") {
    problems.push(
      `sort: superfluous because we can apply aggregator ${show(aggregator)} to unsorted items`
    );
  }
  if (!Array.isArray(sort)) {
    return [...problems, "sort: not an array"];
  }
  const sorts = sort.map(fieldsOf);
  for (const [index, { direction, field }] of sorts.entries()) {
    const found = [fieldProblem(field, "sort"), directionProblem(direction)];
    problems.push(
      ...found.filter(isPresent).map((text) => `sort[${index}]: ${text}`)
    );
  }
  const frequent = sorts.filter(
    ({ field }) => listOf(field)[0] === "frequency"
  ).length;
  if (frequent && frequent < sorts.length) {
    problems.push(
      'sort: sorting by non-["frequency"] field is pointless because we are going to sort the picked values by ["frequency"]'
    );
  }
  if (frequent && !pick) {
    problems.push(
      'sort: sorting by ["frequency"] is impossible because no values have been picked'
    );
  }
  return problems;
};
const pickProblems = ({ pick, reduce }: Fields) => {
  if (!pick) {
    return [];
  }
  const problem = fieldProblem(fieldsOf(pick)["field"], "pick");
  return [
    ...(fieldsOf(reduce)["aggregator"] === "count"
      ? [
          'pick: superfluous because we can apply aggregator "count" to raw events',
        ]
      : []),
    ...(problem ? [`pick: ${problem}`] : []),
  ];
};
const valueAggregators: Value[] = ["sum", "avg", "max", "min"];
const reduceProblems = ({ pick, reduce, sort }: Fields) => {
  if (!reduce) {
    return [];
  }
  const { aggregator, n: position } = fieldsOf(reduce);
  const label = `aggregator ${show(aggregator)}`;
  const index = `index ${show(position)}`;
  const problems: string[] = [];
  if (![...valueAggregators, "count", "nth"].includes(aggregator)) {
    problems.push(`reduce: ${label} is unknown`);
  }
  if (valueAggregators.includes(aggregator) && !pick) {
    problems.push(
      `reduce: ${label} is impossible to use because no values have been picked`
    );
  }
  if (aggregator !== "nth") {
    return position === undefined
      ? problems
      : [...problems, `reduce: ${index} is defined (not mandated by ${label})`];
  }
  if (!Number.isInteger(position) || Number(position) < 0) {
    problems.push(
      `reduce: ${index} is not a non-negative integer (mandated by ${label})`
    );
  }
  if (!sort) {
    problems.push(
      'reduce: aggregator "nth" is meaningless without a specific sort order'
    );
  }
  return problems;
};

/** Find what is wrong with a query, in the words that existing pages see. */
export const specProblems = (spec: Value) => {
  if (spec === undefined) {
    return ["rule is undefined"];
  }
  if (!isFields(spec)) {
    return ["rule is not an Object"];
  }
  return [
    ...(spec["version"] === "0.2" ? [] : ['version: not "0.2"']),
    ...filterProblems(spec["filter"]),
    ...sortProblems(spec),
    ...pickProblems(spec),
    ...reduceProblems(spec),
  ];
};
