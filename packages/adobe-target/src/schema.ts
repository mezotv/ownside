import {
  isCount,
  isFilled,
  isHandler,
  isMissing,
  isOptions,
  isWritten,
} from "./options.js";
import type { Option, Options } from "./options.js";

export type Warn = (message: string) => void;
/** Check a value and return it, possibly with defaults. A problem is thrown. */
export type Rule = (value: Option, path?: string, warn?: Warn) => Option;

const expectation = (value: Option, path: string | undefined, label: string) =>
  new Error(`'${path}': Expected ${label}, but got ${JSON.stringify(value)}.`);

/** A missing value satisfies every rule apart from `required`. */
const check =
  (accepts: (value: Option) => boolean, label: string): Rule =>
  (value, path) => {
    if (!isMissing(value) && !accepts(value)) {
      throw expectation(value, path, label);
    }
    return value;
  };

/** Apply rules in order. The first problem ends the check. */
export const all =
  (...rules: Rule[]): Rule =>
  (value, path, warn) => {
    let current = value;
    for (const rule of rules) {
      current = rule(current, path, warn);
    }
    return current;
  };

export const required = (rule: Rule) =>
  all(rule, (value, path) => {
    if (isMissing(value)) {
      throw new Error(`'${path}' is a required option`);
    }
    return value;
  });
export const fallback = (rule: Rule, preset: Option) =>
  all(rule, (value) => (isMissing(value) ? preset : value));

export const anything: Rule = (value) => value;
export const text = check(isWritten, "a string");
export const flag = check(
  (value) => value === true || value === false,
  "true or false"
);
export const handler = check(isHandler, "a function");
export const number = check(isCount, "a number");
export const integer = all(number, check(Number.isInteger, "an integer"));
export const filledText = all(text, check(isFilled, "a non-empty string"));
export const domain = all(
  text,
  check((value) => /^[a-z0-9.-]+$/iu.test(String(value)), "a valid domain")
);
export const pattern = all(
  text,
  check((value) => {
    try {
      // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
      return Boolean(new RegExp(String(value)));
    } catch {
      return false;
    }
  }, "a regular expression")
);
export const between = (low: number, high: number) =>
  all(
    number,
    check(
      (value) => Number(value) >= low,
      `a number greater than or equal to ${low}`
    ),
    check(
      (value) => Number(value) <= high,
      `a number less than or equal to ${high}`
    )
  );

export const anyOf =
  (rules: Rule[], label: string): Rule =>
  (value, path, warn) => {
    for (const rule of rules) {
      try {
        return rule(value, path, warn);
      } catch {
        // Another alternative may accept the value.
      }
    }
    throw expectation(value, path, label);
  };
export const oneOf = (...values: string[]) =>
  check(
    (value) => values.includes(String(value)),
    `one of these values: ${JSON.stringify(values)}`
  );

const collect = () => {
  const problems: string[] = [];
  return {
    attempt(task: () => void) {
      try {
        task();
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    },
    finish() {
      if (problems.length > 0) {
        throw new Error(problems.join("\n"));
      }
    },
  };
};

export const list = (
  item: Rule,
  { filled = false, unique = false } = {}
): Rule => {
  const rules: Rule[] = [
    check(Array.isArray, "an array"),
    (value, path, warn) => {
      if (!Array.isArray(value)) {
        return value;
      }
      const errors = collect();
      const checked: Option[] = [];
      for (const [index, entry] of value.entries()) {
        errors.attempt(() => {
          checked.push(item(entry, `${path}[${index}]`, warn));
        });
      }
      errors.finish();
      return checked;
    },
  ];
  if (filled) {
    rules.push(
      check(
        (value) => Array.isArray(value) && value.length > 0,
        "a non-empty array"
      )
    );
  }
  if (unique) {
    rules.push(
      check(
        (value) =>
          Array.isArray(value) &&
          new Set(value.map(String)).size === value.length,
        "array values to be unique"
      )
    );
  }
  return all(...rules);
};

const below = (path: string | undefined, key: string) =>
  path ? `${path}.${key}` : key;

export type Schema = ReadonlyMap<string, Rule>;
export const schema = (rules: Record<string, Rule>): Schema =>
  new Map(Object.entries(rules));

/** Check the known members of an object and keep the others as they are. */
export const recordOf = (fields: Schema): Rule =>
  all(check(isOptions, "an object"), (value, path, warn) => {
    if (!isOptions(value)) {
      return value;
    }
    const errors = collect();
    const checked: Options = {};
    for (const [key, rule] of fields) {
      errors.attempt(() => {
        const result = rule(value[key], below(path, key), warn);
        if (result !== undefined) {
          checked[key] = result;
        }
      });
    }
    errors.finish();
    return { ...value, ...checked };
  });

/** Refuse members that the schema does not name. */
export const known =
  (fields: Schema): Rule =>
  (value, path) => {
    const unknown = isOptions(value)
      ? Object.keys(value).filter((key) => !fields.has(key))
      : [];
    if (unknown.length > 0) {
      throw new Error(
        unknown.map((key) => `'${below(path, key)}': Unknown field.`).join("\n")
      );
    }
    return value;
  };
export const exactRecord = (rules: Record<string, Rule>) => {
  const fields = schema(rules);
  return all(recordOf(fields), known(fields));
};
export const openRecord = (rules: Record<string, Rule>) =>
  recordOf(schema(rules));

export const mapOf = (item: Rule): Rule =>
  all(check(isOptions, "an object"), (value, path, warn) => {
    if (!isOptions(value)) {
      return value;
    }
    const errors = collect();
    const checked: Options = {};
    for (const [key, entry] of Object.entries(value)) {
      errors.attempt(() => {
        const result = item(entry, below(path, key), warn);
        if (result !== undefined) {
          checked[key] = result;
        }
      });
    }
    errors.finish();
    return checked;
  });

export const deprecated = (rule: Rule, message: string) =>
  all(rule, (value, path, warn) => {
    if (value !== undefined) {
      warn?.(path ? `'${path}': ${message}` : message);
    }
    return value;
  });

const identity = exactRecord({
  authenticatedState: oneOf("ambiguous", "authenticated", "loggedOut"),
  id: text,
  namespace: exactRecord({ code: text }),
  primary: flag,
  xid: text,
});
export const identityMap = mapOf(required(list(identity)));
export const overrides = openRecord({});
