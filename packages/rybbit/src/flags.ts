import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const evaluationLimit = 2000;

/** Fetch the flags for this visitor. Gives nothing when the service does not answer in time. */
export const evaluateFlags = async (
  address: string,
  context: Fields,
  signal: AbortSignal
) => {
  try {
    const response = await fetch(address, {
      body: JSON.stringify(context),
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: AbortSignal.any([signal, AbortSignal.timeout(evaluationLimit)]),
    });
    return response.ok ? parseFields(await response.text()) : undefined;
  } catch {
    // The page keeps the flags that it has.
  }
};

/** Events carry flag values as text. */
export const flagText = (value: Value) => {
  if (value === undefined || value === null) {
    return "";
  }
  return isText(value) || isNumber(value) || isFlag(value)
    ? String(value)
    : JSON.stringify(value);
};

/** Hold the evaluated flags and report the first use of each value. */
export const flagStore = (expose: (properties: Fields) => void) => {
  let current: Fields = {};
  const exposed = new Set<string>();
  const read = (name: string) =>
    Object.hasOwn(current, name) && isFields(current[name])
      ? current[name]
      : undefined;
  // A visitor outside a multivariate flag has no variant name.
  const assigned = (name: string) => {
    const flag = read(name);
    return flag?.flagType === "multivariate" && !isText(flag.value)
      ? undefined
      : flag;
  };
  const collect = (
    find: typeof read,
    pick: (flag: Fields) => Value
  ): Fields => {
    const found: Fields = {};
    for (const name of Object.keys(current)) {
      const flag = find(name);
      const value = flag && pick(flag);
      if (value !== undefined) {
        found[name] = value;
      }
    }
    return found;
  };
  return {
    describe: () => collect(assigned, ({ value }) => flagText(value)),
    payload(name: string, fallback?: Value) {
      const payload = read(name)?.payload;
      return payload === undefined ? fallback : payload;
    },
    payloads: () => collect(read, ({ payload }) => payload),
    replace(flags: Value) {
      current = fieldsOf(flags);
    },
    value(name: string, fallback?: Value) {
      const flag = assigned(name);
      if (!flag) {
        return fallback;
      }
      const { reason, value, version } = flag;
      const key = JSON.stringify([name, version, value]);
      if (!exposed.has(key)) {
        exposed.add(key);
        expose({ key: name, reason, value: flagText(value), version });
      }
      return value;
    },
    values: () => collect(assigned, ({ value }) => value),
  };
};
