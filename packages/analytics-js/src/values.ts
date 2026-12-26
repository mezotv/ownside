/** Data that callers pass to an Analytics.js method and that JSON can carry. */
export type Value =
  | string
  | number
  | boolean
  | null
  | undefined
  | Date
  | Value[]
  | Fields;
export interface Fields {
  [key: string]: Value;
}

type Callable = (...values: never[]) => void;
const tag = (value: Value | Callable) =>
  Object.prototype.toString.call(value).slice(8, -1);

/** Tell a function apart from data, also when it comes from another frame. */
export const isCallable = <Method extends Callable>(
  value: Value | Method
): value is Method => tag(value).endsWith("Function");

export const isText = (value: Value): value is string =>
  tag(value) === "String";
export const isNumber = (value: Value): value is number =>
  tag(value) === "Number";
export const isFlag = (value: Value): value is boolean =>
  value === true || value === false;
/** A plain record. Arrays, dates and functions do not qualify. */
export const isFields = (value: Value): value is Fields =>
  tag(value) === "Object";
export const isPresent = <Item>(
  value: Item | null | undefined
): value is Item => value !== null && value !== undefined;

export const fieldsOf = (value: Value): Fields =>
  isFields(value) ? value : {};
export const textOf = (value: Value) => (isText(value) ? value : undefined);

/** Copy records and lists. Other instances, such as dates and elements, are shared. */
export const copy = <Item extends Value>(value: Item): Item => {
  if (Array.isArray(value)) {
    // SAFETY: Mapping a list with this function keeps the type of every member.
    return value.map((item) => copy(item)) as Item;
  }
  if (isFields(value)) {
    const entries = Object.entries(value).map(([key, item]) => [
      key,
      copy(item),
    ]);
    // SAFETY: The new record has the same keys and copies of the same values.
    return Object.fromEntries(entries) as Item;
  }
  return value;
};

/** Read a dotted path. */
export const readPath = (source: Value, path: string): Value => {
  let current = source;
  for (const key of path.split(".")) {
    if (isFields(current)) {
      current = current[key];
    } else if (Array.isArray(current)) {
      current = key === "length" ? current.length : current[Number(key)];
    } else {
      return undefined;
    }
  }
  return current;
};

const readKey = (source: Fields | Value[], key: string) =>
  Array.isArray(source) ? source[Number(key)] : source[key];
const writeKey = (target: Fields | Value[], key: string, value: Value) => {
  if (Array.isArray(target)) {
    target[Number(key)] = value;
  } else {
    target[key] = value;
  }
};
const reserved = new Set(["__proto__", "constructor", "prototype"]);

/** Write a dotted path and create the records in between. */
export const writePath = (target: Fields, path: string, value: Value) => {
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  if (reserved.has(last) || keys.some((key) => reserved.has(key))) {
    return;
  }
  let current: Fields | Value[] = target;
  for (const [index, key] of keys.entries()) {
    let next: Value = readKey(current, key);
    if (!isFields(next) && !Array.isArray(next)) {
      // A number after this key asks for a list.
      next = /^\d+$/u.test(keys[index + 1] ?? last) ? [] : {};
      writeKey(current, key, next);
    }
    current = next;
  }
  writeKey(current, last, value);
};

/** Parse external JSON and accept only a record. */
export const parseFields = (text: string | null): Fields | undefined => {
  try {
    const parsed: Value = JSON.parse(text ?? "null");
    return isFields(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};
