/** Data that a page passes to a tag and that JSON can carry. */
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

// Object.prototype.toString also recognizes values from another frame.
const tag = (value: Value) =>
  Object.prototype.toString.call(value).slice(8, -1);

export const isText = (value: Value): value is string =>
  tag(value) === "String";
export const isNumber = (value: Value): value is number =>
  tag(value) === "Number";
export const isFlag = (value: Value): value is boolean =>
  value === true || value === false;
export const isDate = (value: Value): value is Date => tag(value) === "Date";
/** A plain record. Arrays, dates and functions do not qualify. */
export const isFields = (value: Value): value is Fields =>
  tag(value) === "Object";
export const isPresent = <Item>(
  value: Item | null | undefined
): value is Item => value !== null && value !== undefined;

export const fieldsOf = (value: Value): Fields =>
  isFields(value) ? value : {};
export const listOf = (value: Value): Value[] =>
  Array.isArray(value) ? value : [];
export const textOf = (value: Value) => (isText(value) ? value : undefined);
export const numberOf = (value: Value) => (isNumber(value) ? value : undefined);

/** Parse external JSON. Invalid text gives undefined. */
export const parseValue = (text: string | null | undefined): Value => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return undefined;
  }
};

/** Parse external JSON and accept only a record. */
export const parseFields = (text: string | null | undefined) => {
  const parsed = parseValue(text);
  return isFields(parsed) ? parsed : undefined;
};

/** Copy records and lists. Dates are shared. */
export const copyValue = <Item extends Value>(value: Item): Item => {
  if (Array.isArray(value)) {
    // SAFETY: Copying every member keeps the type of the list.
    return value.map((item) => copyValue(item)) as Item;
  }
  if (isFields(value)) {
    const entries = Object.entries(value).map(([key, item]) => [
      key,
      copyValue(item),
    ]);
    // SAFETY: The new record has the same keys and copies of the same values.
    return Object.fromEntries(entries) as Item;
  }
  return value;
};

const isPlain = <Input>(value: Input) => {
  const prototype = Object.getPrototypeOf(value);
  // The base prototype of another frame also has no prototype of its own.
  return prototype === null || Object.getPrototypeOf(prototype) === null;
};
const copyMember = <Input>(
  input: Input,
  copies: Map<object, object>
): Input => {
  if (Object(input) !== input) {
    return input;
  }
  // SAFETY: Only objects reach this line.
  const source = input as Input & object;
  const known = copies.get(source);
  if (known) {
    // SAFETY: The map holds the copy of this same object.
    return known as Input;
  }
  if (Array.isArray(source)) {
    const list: object[] = [];
    copies.set(source, list);
    for (const item of source) {
      list.push(copyMember(item, copies));
    }
    // SAFETY: Copying every member keeps the type of the list.
    return list as Input;
  }
  if (!isPlain(source)) {
    return input;
  }
  const record = {};
  copies.set(source, record);
  for (const [key, item] of Object.entries(source)) {
    Object.defineProperty(record, key, {
      configurable: true,
      enumerable: true,
      value: copyMember(item, copies),
      writable: true,
    });
  }
  // SAFETY: The record has the same keys and copies of the same values.
  return record as Input;
};
/**
 * Copy what a page passes to a command that runs or repeats later. A change that
 * the page makes to its own object after the call then has no effect. Lists and
 * plain records are copied. Elements, functions and class instances are shared.
 */
export const copyInput = <Input>(input: Input): Input =>
  copyMember(input, new Map());

/** Remove members that JSON would leave out or that carry no information. */
export const compact = (value: Fields): Fields =>
  Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  );
