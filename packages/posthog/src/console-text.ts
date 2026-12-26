import { isError, isFlag, isMissing, isRecord, isText } from "./values.js";
import type { Loose, Properties, Value } from "./values.js";

const longestBody = 10_000;
const mostAttributes = 50;
const largestAttributes = 10_000;

const kindOf = (value: Loose) =>
  Object.prototype.toString.call(value).slice(8, -1);
const isObject = (value: Value): value is Properties => value === Object(value);
/** JSON has no form for these, so they are left out. */
const isSkipped = (value: Value) =>
  value === undefined || /^(?:.*Function|Symbol|BigInt)$/u.test(kindOf(value));
const fieldsOf = (value: Properties): [string, Value][] => {
  const fields = Object.keys(value).flatMap((name): [string, Value][] => {
    try {
      return [[name, value[name]]];
    } catch {
      // A getter failed, so report the other fields.
      return [];
    }
  });
  if (!(value instanceof Error)) {
    return fields;
  }
  const known: Record<string, Value> = Object.fromEntries(fields);
  return Object.entries({
    ...known,
    message: value.message,
    name: value.name,
    stack: value.stack,
  });
};

/** Write values as JSON until the text is as long as PostHog accepts. */
class ConsoleText {
  readonly #parents = new Set<Value>();
  #text = "";
  truncated = false;

  get #left() {
    return longestBody - this.#text.length;
  }
  get text() {
    return `${this.#text}${this.truncated ? "..." : ""}`;
  }
  raw(text: string) {
    if (this.#left <= 0 || text.length > this.#left) {
      this.#text += text.slice(0, Math.max(this.#left, 0));
      this.truncated = true;
      return false;
    }
    this.#text += text;
    return true;
  }
  #quoted(text: string) {
    const whole = JSON.stringify(text);
    if (whole.length <= this.#left) {
      return this.raw(whole);
    }
    this.truncated = true;
    let shown = text.slice(0, Math.max(this.#left - 2, 0));
    while (shown && JSON.stringify(shown).length > this.#left) {
      const excess = JSON.stringify(shown).length - this.#left;
      shown = shown.slice(0, -Math.max(1, Math.floor(excess / 6)));
    }
    if (this.#left >= 2) {
      this.raw(JSON.stringify(shown));
    }
    return false;
  }
  /** Return false when nothing more fits. */
  value(value: Value, inList = false): boolean {
    if (isSkipped(value)) {
      return !inList || this.raw("null");
    }
    if (isText(value)) {
      return this.#quoted(value.valueOf());
    }
    if (isMissing(value) || isFlag(value) || !isObject(value)) {
      return this.raw(JSON.stringify(value));
    }
    if (this.#parents.has(value)) {
      return this.#quoted("[Circular]");
    }
    this.#parents.add(value);
    if ("toJSON" in value) {
      try {
        // SAFETY: The call fails, and is ignored, when this is not a method.
        const { toJSON } = value as Properties & { toJSON: () => Value };
        return this.value(toJSON.call(value), inList);
      } catch {
        // Write the fields of the object instead.
      }
    }
    return Array.isArray(value) ? this.#list(value) : this.#record(value);
  }
  #list(values: Value[]) {
    if (!this.raw("[")) {
      return false;
    }
    for (const [index, value] of values.entries()) {
      if ((index > 0 && !this.raw(",")) || !this.value(value, true)) {
        return false;
      }
    }
    return this.raw("]");
  }
  #record(values: Properties) {
    if (!this.raw("{")) {
      return false;
    }
    let isFirst = true;
    for (const [name, value] of fieldsOf(values)) {
      if (isSkipped(value)) {
        continue;
      }
      const key = `${isFirst ? "" : ","}${JSON.stringify(name)}:`;
      if (key.length >= this.#left) {
        this.truncated = true;
        return false;
      }
      this.raw(key);
      isFirst = false;
      if (!this.value(value)) {
        return false;
      }
    }
    return this.raw("}");
  }
}

/** Turn nested fields into attributes such as "order.total". */
const flatten = (fields: readonly [string, Value][], source: Value) => {
  const result: Properties = {};
  const seen = new Set<Value>([source]);
  let keys = mostAttributes;
  let size = largestAttributes;
  const add = (name: string, value: Value) => {
    keys -= 1;
    size -= name.length + String(value).length;
    if (keys <= 0 || size <= 0) {
      result.attributes_truncated = true;
      return false;
    }
    result[name] = value;
    return true;
  };
  const visit = (name: string, value: Value): boolean => {
    if (Array.isArray(value) || !isObject(value)) {
      return add(name, value);
    }
    if (seen.has(value)) {
      return add(name, "[Circular]");
    }
    seen.add(value);
    return Object.entries(value).every(([key, item]) =>
      visit(`${name}.${key}`, item)
    );
  };
  fields.every(([name, value]) => visit(name, value));
  return result;
};

const ownFields = (value: Error | Properties): [string, Value][] =>
  isError(value) ? Object.entries<Value>({}) : Object.entries(value);

/** Describe console output as one line of text and searchable attributes. */
export const describeConsole = (values: Value[]) => {
  const writer = new ConsoleText();
  for (const [index, value] of values.entries()) {
    if ((index > 0 && !writer.raw(" ")) || !writer.value(value)) {
      break;
    }
  }
  const [first] = values;
  return {
    attributes: {
      ...(writer.truncated && { body_truncated: "true" }),
      ...(isRecord(first) || isError(first)
        ? flatten(ownFields(first), first)
        : undefined),
    },
    body: writer.text,
  };
};
