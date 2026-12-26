import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { History } from "./history.js";

/** What a rule leads to: an item to show or a change to the event history. */
export type Consequence = Fields;
type Compare = (actual: Value, expected: Value) => boolean;

const words =
  (compare: (actual: string, expected: string) => boolean): Compare =>
  (actual, expected) =>
    isPresent(expected) &&
    !isFields(expected) &&
    compare(String(actual).toLowerCase(), String(expected).toLowerCase());
const numbers =
  (compare: (actual: number, expected: number) => boolean): Compare =>
  (actual, expected) =>
    isNumber(actual) && isNumber(expected) && compare(actual, expected);

const isScalar = (value: Value) =>
  isPresent(value) && !isFields(value) && !Array.isArray(value);
const any = (compare: Compare) => (actual: Value, values: Value[]) =>
  isScalar(actual) && values.some((expected) => compare(actual, expected));
const none = (compare: Compare) => (actual: Value, values: Value[]) =>
  isScalar(actual) && !values.some((expected) => compare(actual, expected));

const equal = words((actual, expected) => actual === expected);
const includes = words((actual, expected) => actual.includes(expected));
const matchers = new Map<string, (actual: Value, values: Value[]) => boolean>([
  ["co", any(includes)],
  ["eq", any(equal)],
  ["ew", any(words((actual, expected) => actual.endsWith(expected)))],
  ["ex", (actual) => isPresent(actual)],
  ["ge", any(numbers((actual, expected) => actual >= expected))],
  ["gt", any(numbers((actual, expected) => actual > expected))],
  ["le", any(numbers((actual, expected) => actual <= expected))],
  ["lt", any(numbers((actual, expected) => actual < expected))],
  ["nc", none(includes)],
  ["ne", none(equal)],
  ["nx", (actual) => !isPresent(actual)],
  ["sw", any(words((actual, expected) => actual.startsWith(expected)))],
]);

const counts = new Map<string, (count: number, value: Value) => boolean>([
  ["eq", (count, value) => count === value],
  ["ge", (count, value) => count >= Number(value)],
  ["gt", (count, value) => count > Number(value)],
  ["le", (count, value) => count <= Number(value)],
  ["lt", (count, value) => count < Number(value)],
  ["ne", (count, value) => count !== value],
]);

const firstName = (event: Fields, names: string[]) =>
  names.find((name) => event[name] !== undefined);
/** Rules name events in several ways. Return the form that the history uses. */
const historyEvent = (event: Value): Fields | undefined => {
  const record = fieldsOf(event);
  const type = firstName(record, ["iam.eventType", "eventType", "type"]);
  const id = firstName(record, ["iam.id", "id"]);
  if (!type || !id) {
    return;
  }
  const { [id]: eventId, [type]: eventType, ...rest } = record;
  return { ...rest, eventId, eventType };
};

type Test = (context: Fields) => boolean;
const historical = (definition: Fields, history: History): Test => {
  const { from, matcher, searchType, to, value } = definition;
  const start = Number(from ?? 0);
  const end = Number(to ?? Infinity);
  const events = listOf(definition["events"]).map(historyEvent);
  const timesOf = (event: Fields | undefined) =>
    event ? history.times(event) : undefined;
  const within = (event: Fields | undefined) =>
    (timesOf(event) ?? []).filter((time) => time >= start && time <= end);
  const ordered = () => {
    let previous = start;
    return events.every((event) => {
      const [first] = timesOf(event) ?? [];
      const follows = first !== undefined && first >= previous && first <= end;
      previous = first ?? previous;
      return follows;
    });
  };
  /** The place in the list of the event that happened last. */
  const latest = () => {
    if (events.includes(undefined)) {
      return -1;
    }
    let found = { index: -1, time: 0 };
    for (const [index, event] of events.entries()) {
      const time = within(event).at(-1) ?? 0;
      if (time > found.time) {
        found = { index, time };
      }
    }
    return found.index;
  };
  const count = () => {
    if (searchType === "mostRecent") {
      return latest();
    }
    return searchType === "ordered"
      ? Number(ordered())
      : events.flatMap(within).length;
  };
  return () => counts.get(String(matcher))?.(count(), value) ?? false;
};

const readCondition = (condition: Value, history: History): Test => {
  const { definition, type } = fieldsOf(condition);
  const details = fieldsOf(definition);
  switch (type) {
    case "group": {
      const tests = listOf(details["conditions"]).map((item) =>
        readCondition(item, history)
      );
      if (details["logic"] === "and") {
        return (context) => tests.every((test) => test(context));
      }
      return (context) =>
        details["logic"] === "or" && tests.some((test) => test(context));
    }
    case "historical": {
      return historical(details, history);
    }
    case "matcher": {
      const matcher = matchers.get(String(details["matcher"]));
      const values = listOf(details["values"]);
      return (context) =>
        matcher?.(context[String(details["key"])], values) ?? false;
    }
    default: {
      throw new Error("Can not parse condition");
    }
  }
};

interface Rule {
  consequences: Consequence[];
  key: string | undefined;
  test: Test;
}
const run = (rules: Rule[], context: Fields) =>
  rules
    .filter(({ test }) => test(context))
    .flatMap(({ consequences }) => consequences);

// oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
const xor = (left: number, right: number) => left ^ right;
// oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
const shifted = (value: number, bits: number) => value ^ (value >>> bits);
const rotate = (value: number, bits: number) =>
  // oxlint-disable-next-line no-bitwise -- The hash is defined on 32-bit words.
  (value << bits) | (value >>> (32 - bits));
const scramble = (block: number) =>
  Math.imul(rotate(Math.imul(block, 0xcc_9e_2d_51), 15), 0x1b_87_35_93);
/** The signed 32-bit Murmur3 hash of the text's UTF-16 code units. */
export const murmurText = (value: string) => {
  // Pairs of code units make up the 32-bit blocks. The last one can be alone.
  const units = Array.from({ length: value.length }, (_unit, index) =>
    // oxlint-disable-next-line unicorn/prefer-code-point -- The hash reads code units.
    value.charCodeAt(index)
  );
  let hash = 0;
  for (let index = 0; index + 1 < units.length; index += 2) {
    const block = (units[index] ?? 0) + (units[index + 1] ?? 0) * 0x1_00_00;
    hash = Math.imul(rotate(xor(hash, scramble(block)), 13), 5) + 0xe6_54_6b_64;
  }
  if (units.length % 2 === 1) {
    hash = xor(hash, scramble(units.at(-1) ?? 0));
  }
  hash = xor(hash, units.length * 2);
  hash = Math.imul(shifted(hash, 16), 0x85_eb_ca_6b);
  hash = Math.imul(shifted(hash, 13), 0xc2_b2_ae_35);
  return shifted(hash, 16);
};
/** Place an ID between 0 and 100 with two decimals. */
export const allocationOf = (id: string, buckets: number) => {
  const bucket = Math.abs(murmurText(id)) % buckets;
  return Math.round((bucket / buckets) * 10_000) / 100;
};

/** Target divides visitors between experiences without asking the service. */
const targetRules = (rules: Rule[], metadata: Fields) => {
  const { buckets, identityTemplate } = fieldsOf(metadata["providerData"]);
  if (!identityTemplate || !buckets) {
    const missing = identityTemplate ? "Buckets is" : "Identity template is";
    throw new Error(`${missing} missing in provider data`);
  }
  const keys = [...new Set(rules.map(({ key }) => key))].filter(isPresent);
  return (context: Fields) => {
    // The context is flat, so a nested record can only come from the page.
    const identities = fieldsOf(fieldsOf(context["xdm"])["identityMap"]);
    if (!isFields(context["xdm"])) {
      throw new Error("XDM object is missing in the context");
    }
    const identity = fieldsOf(listOf(identities["ECID"])[0])["id"];
    if (!identity) {
      throw new Error("ECID identity is missing in the identities array");
    }
    return [
      ...run(
        rules.filter(({ key }) => !key),
        context
      ),
      ...keys.flatMap((name) => {
        const id = String(identityTemplate)
          .replace("<key>", name)
          .replace("<identity>", String(identity));
        const allocation = allocationOf(id, Number(buckets));
        return run(
          rules.filter(({ key }) => key === name),
          { allocation, ...context }
        );
      }),
    ];
  };
};

/** Prepare a ruleset. Conditions of an unknown type are refused at once. */
export const readRuleset = (ruleset: Fields, history: History) => {
  const metadata = fieldsOf(ruleset["metadata"]);
  const rules = listOf(ruleset["rules"]).map((item): Rule => {
    const { condition, consequences, key } = fieldsOf(item);
    return {
      consequences: listOf(consequences).filter(isFields),
      key: key ? String(key) : undefined,
      test: readCondition(condition, history),
    };
  });
  return metadata["provider"] === "TGT"
    ? targetRules(rules, metadata)
    : (context: Fields) => run(rules, context);
};
