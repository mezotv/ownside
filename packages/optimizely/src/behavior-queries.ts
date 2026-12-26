import {
  compact,
  fieldsOf,
  isFields,
  isNumber,
  listOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { behaviorEvents } from "./behavior-events.js";
import type { BehaviorEvent } from "./records.js";
import { audienceRules, queryRule } from "./rule-specs.js";
import { execute } from "./rules.js";
import type { Row } from "./rules.js";
import type { Runtime } from "./runtime.js";

/** The form in which pages see an event. */
const toPublic = (row: Row, legacy: boolean): Value => {
  if (Array.isArray(row) || !("n" in row)) {
    return row;
  }
  const { c: category, n: name, o: tags = {}, r, si, t: time, y: type } = row;
  const common = { category, name, session_index: si, tags, type };
  if (legacy) {
    const timestamp = new Date(Number(time));
    return compact({ ...common, revenue: r, timestamp });
  }
  if (isFields(tags) && r) {
    // The original adds this tag to the event, so later results have it too.
    tags["revenue"] = r;
  }
  return compact({ ...common, time });
};
const legacyProblems = (query: Fields, modifiers: string[]) => {
  const problems: string[] = [];
  if (query["count"]) {
    problems.push('Unexpected "count" clause specified');
  }
  const { modifier } = fieldsOf(query["pick"]);
  if (modifier && !modifiers.includes(String(modifier))) {
    problems.push(`Invalid "pick" modifier "${String(modifier)}"`);
  }
  for (const filter of listOf(query["filters"]).map(fieldsOf)) {
    if (filter["modifier"] !== undefined) {
      problems.push(
        `Unexpected "filter" modifier "${String(filter["modifier"])}"`
      );
    }
  }
  return problems;
};
const runLegacy = (
  events: BehaviorEvent[],
  query: Fields,
  modifiers: string[]
) => {
  const problems = legacyProblems(query, modifiers);
  if (problems.length) {
    throw new Error(problems.join("\n"));
  }
  const [rule, ...others] = audienceRules(query);
  if (!rule || others.length) {
    throw new Error(
      "Invalid query descriptor; verify that no aggregators are specified"
    );
  }
  return execute(rule, events);
};

/** The `behavior` module, which queries what the visitor did. */
export const behaviorApi = (runtime: Runtime) => ({
  getByFrequency(query: Fields = {}) {
    const pick = fieldsOf(query["pick"]);
    if (!query["pick"]) {
      throw new Error('No "pick" clause provided in query descriptor');
    }
    if (!pick["name"]) {
      throw new Error('No field name provided in "pick" clause');
    }
    const modifier = pick["modifier"] || "most_frequent";
    return runLegacy(
      behaviorEvents(runtime),
      { ...query, pick: { ...pick, modifier } },
      ["most_frequent", "least_frequent"]
    );
  },
  getEvents(query?: Fields | number) {
    const events = behaviorEvents(runtime);
    if (query === undefined) {
      return events.map((event) => toPublic(event, true));
    }
    if (isNumber(query)) {
      if (query <= 0) {
        throw new Error(`Count must be a positive integer, got ${query}`);
      }
      return events.slice(-query).map((event) => toPublic(event, true));
    }
    return runLegacy(events, query, ["most_recent", "least_recent"]).map(
      (row) => toPublic(row, true)
    );
  },
  query(query: Fields): Value {
    const rows = execute(queryRule(query), behaviorEvents(runtime));
    const results: Value[] = rows.map((row) => toPublic(row, false));
    const isCount = fieldsOf(query["reduce"])["aggregator"] === "count";
    const values = query["pick"] || isCount ? results.flat() : results;
    return query["reduce"] ? values[0] : values;
  },
});

/** Evaluate the visitor attributes that a project defines as rules. */
export const customBehavior = (runtime: Runtime) => {
  const values: Fields = {};
  const events = behaviorEvents(runtime);
  for (const attribute of Object.values(runtime.catalog.attributes)) {
    try {
      const rule = queryRule(parseValue(attribute.rule_json));
      const [row, ...others] = events.length ? execute(rule, events) : [];
      values[attribute.id] =
        row && !others.length
          ? (Array.isArray(row) ? row[0] : fieldsOf(row)["0"]) || undefined
          : undefined;
    } catch {
      runtime.log.debug(
        "A visitor attribute has an invalid rule",
        attribute.id
      );
    }
  }
  return values;
};
