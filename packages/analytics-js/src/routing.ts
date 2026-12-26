import type { AnalyticsEvent } from "./context.js";
import { matchesGlob } from "./glob.js";
import type { DestinationMiddleware } from "./middleware.js";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  parseFields,
  readPath,
  writePath,
} from "./values.js";
import type { Fields, Value } from "./values.js";

/** One destination filter from the account settings, as its JSON describes it. */
export interface RoutingRule extends Fields {
  destinationName?: string;
  matchers: Fields[];
  /** The transformers of each matcher, in the same order. */
  transformers: Fields[][];
}

const kindOf = (value: Value) => {
  if (value === undefined) {
    return "undefined";
  }
  if (isText(value)) {
    return "string";
  }
  if (isNumber(value)) {
    return "number";
  }
  return value === true || value === false ? "boolean" : "object";
};

/** A list stays a list, a record holds a literal, and a text is a path. */
const operand = (item: Value, event: Fields): Value => {
  if (Array.isArray(item)) {
    return item;
  }
  if (isFields(item)) {
    return item.value;
  }
  return isText(item) ? readPath(event, item) : undefined;
};

const equal = (first: Value, second: Value) =>
  kindOf(first) === "object" && kindOf(second) === "object"
    ? JSON.stringify(first) === JSON.stringify(second)
    : first === second;

const compare = (operator: string, first: Value, second: Value) => {
  if (!isNumber(first) || !isNumber(second)) {
    return false;
  }
  switch (operator) {
    case "<": {
      return first < second;
    }
    case "<=": {
      return first <= second;
    }
    case ">": {
      return first > second;
    }
    default: {
      return first >= second;
    }
  }
};

const sizeOf = (value: Value) => {
  if (value === null) {
    return 0;
  }
  return Array.isArray(value) || isText(value) ? value.length : Number.NaN;
};

const texts = (
  first: Value,
  second: Value,
  test: (first: string, second: string) => boolean
) => isText(first) && isText(second) && test(first, second);

const nestable = new Map([
  ["contains", 3],
  ["length", 2],
  ["lowercase", 2],
  ["match", 3],
  ["typeof", 2],
]);
/** Evaluate the parsed form of a filter query. */
const evaluate = (expression: Value, event: Fields): Value => {
  if (!Array.isArray(expression)) {
    return operand(expression, event) === true;
  }
  const [operator, ...parts] = expression;
  const [left, right] = parts;
  /** Only comparisons accept another expression as an operand. */
  const comparand = (item: Value): Value => {
    const value = operand(item, event);
    const [name] = Array.isArray(value) ? value : [];
    const nested =
      Array.isArray(value) &&
      isText(name) &&
      nestable.get(name) === value.length;
    return nested ? evaluate(value, event) : value;
  };
  const first = () => operand(left, event);
  const second = () => operand(right, event);
  switch (operator) {
    case "!": {
      return !evaluate(left, event);
    }
    case "or": {
      return parts.some((part) => Boolean(evaluate(part, event)));
    }
    case "and": {
      return parts.every((part) => Boolean(evaluate(part, event)));
    }
    case "=": {
      return equal(comparand(left), comparand(right));
    }
    case "!=": {
      return !equal(comparand(left), comparand(right));
    }
    case "<":
    case "<=":
    case ">":
    case ">=": {
      return compare(operator, comparand(left), comparand(right));
    }
    case "in": {
      const wanted = first();
      const options = second();
      return (
        Array.isArray(options) &&
        options.some((option) => operand(option, event) === wanted)
      );
    }
    case "contains": {
      return texts(first(), second(), (text, part) => text.includes(part));
    }
    case "match": {
      return texts(first(), second(), matchesGlob);
    }
    case "lowercase": {
      const value = first();
      return isText(value) ? value.toLowerCase() : null;
    }
    case "typeof": {
      return kindOf(first());
    }
    case "length": {
      return sizeOf(first());
    }
    default: {
      throw new Error(`Unsupported filter token: ${String(operator)}`);
    }
  }
};

/** Decide whether a rule applies. The query arrives as JSON inside a string. */
export const matchesRule = (event: Fields, { ir, type }: Fields) => {
  if (type === "all") {
    return true;
  }
  if (type !== "fql") {
    throw new Error(`Unsupported matcher: ${String(type)}`);
  }
  if (!isText(ir) || !ir) {
    return false;
  }
  const expression: Value = JSON.parse(ir);
  return evaluate(expression, event) === true;
};

const forRecords = (
  event: Fields,
  config: Value,
  edit: (record: Fields, names: readonly Value[]) => void
) => {
  for (const [path, names] of Object.entries(fieldsOf(config))) {
    const found = path ? readPath(event, path) : event;
    for (const record of Array.isArray(found) ? found : [found]) {
      if (isFields(record) && Array.isArray(names)) {
        edit(record, names);
      }
    }
  }
};

const removePath = (event: Fields, path: string) => {
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  const parent = keys.length ? readPath(event, keys.join(".")) : event;
  if (isFields(parent) && parent[last]) {
    Reflect.deleteProperty(parent, last);
  }
};

const mapProperties = (event: Fields, config: Fields) => {
  // Every rule reads the original values, also after another rule moved them.
  const original = parseFields(JSON.stringify(event)) ?? {};
  for (const [path, rule] of Object.entries(fieldsOf(config.map))) {
    const parent = path.split(".").slice(0, -1).join(".");
    const { copy, move, to_string: asText, ...rest } = fieldsOf(rule);
    const holder = parent ? readPath(original, parent) : event;
    if (!isFields(holder) && !Array.isArray(holder)) {
      continue;
    }
    const source = isText(copy) && copy ? copy : move;
    if (isText(source) && source) {
      const value = readPath(original, source);
      if (value !== undefined) {
        writePath(event, path, value);
      }
      if (source === move) {
        removePath(event, source);
      }
    } else if ("set" in rest) {
      writePath(event, path, rest.set);
    }
    if (asText) {
      const value = readPath(event, path);
      if (!isText(value) && !isFields(value) && !Array.isArray(value)) {
        const text = value === undefined ? "undefined" : JSON.stringify(value);
        writePath(event, path, text);
      }
    }
  }
};

/**
 * The original hashes the value at the path but loses the result while scaling it,
 * so every value counts as zero. A path keeps all events for any positive share.
 */
const keepsSample = (config: Fields) => {
  const { path, percent } = fieldsOf(config.sample);
  const share = isNumber(percent) ? percent : 0;
  if (share <= 0 || share >= 1) {
    return share >= 1;
  }
  return Boolean(path) || Math.random() <= share;
};

/** Decide whether a sampled event stays, from the "sample_event" settings. */
export type Sampler = (config: Fields, event: Fields) => boolean;

/** Change an event in place. The result is false when a rule drops the event. */
export const transformEvent = (
  event: Fields,
  transformers: readonly Fields[],
  sampler: Sampler = keepsSample
) => {
  for (const { config, type } of transformers) {
    const settings = fieldsOf(config);
    switch (type) {
      case "drop": {
        return false;
      }
      case "drop_properties": {
        forRecords(event, settings.drop, (record, names) => {
          for (const name of names) {
            Reflect.deleteProperty(record, String(name));
          }
        });
        break;
      }
      case "allow_properties": {
        forRecords(event, settings.allow, (record, names) => {
          for (const name of Object.keys(record)) {
            if (!names.includes(name)) {
              Reflect.deleteProperty(record, name);
            }
          }
        });
        break;
      }
      case "sample_event": {
        if (!sampler(settings, event)) {
          return false;
        }
        break;
      }
      case "map_properties": {
        mapProperties(event, settings);
        break;
      }
      case "hash_properties": {
        // Only the servers hash properties.
        break;
      }
      default: {
        throw new Error(`Unsupported transformer: ${String(type)}`);
      }
    }
  }
  return true;
};

const applyRule = (
  event: AnalyticsEvent,
  rule: RoutingRule,
  sampler?: Sampler
) =>
  rule.matchers.every(
    (matcher, index) =>
      !matchesRule(event, matcher) ||
      transformEvent(event, rule.transformers[index] ?? [], sampler)
  );

/** Destination filters from the account settings as destination middleware. */
export const routingMiddleware =
  (rules: readonly RoutingRule[], sampler?: Sampler): DestinationMiddleware =>
  ({ integration, next, payload }) => {
    const own = rules.filter(
      ({ destinationName }) =>
        destinationName === undefined || destinationName === integration
    );
    next(
      own.every((rule) => applyRule(payload.obj, rule, sampler))
        ? payload
        : null
    );
  };

const records = (value: Value) =>
  Array.isArray(value) ? value.filter(isFields) : [];
/** Accept the filters from external settings. */
export const parseRoutingRules = (value: Value): RoutingRule[] =>
  records(value).map(({ destinationName, matchers, transformers }) => {
    const rule: RoutingRule = {
      matchers: records(matchers),
      transformers: (Array.isArray(transformers) ? transformers : []).map(
        records
      ),
    };
    if (isText(destinationName)) {
      rule.destinationName = destinationName;
    }
    return rule;
  });
