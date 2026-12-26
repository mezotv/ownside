type Primitive = string | number | boolean | bigint | symbol | null | undefined;
export type Method = (...args: never[]) => void;
export interface Items {
  [key: string]: Item;
}
/** Anything that a page can hand to the recorder. */
export type Item =
  | Primitive
  | Method
  | Items
  | Item[]
  | Date
  | RegExp
  | Error
  | Event
  | EventTarget
  | Uint8Array
  | ReadonlyMap<Item, Item>
  | ReadonlySet<Item>;

/** Treat a value whose static type carries no information as page data. */
export const inspect = <Source>(source: Source): Item => {
  const holder = Object.fromEntries([["source", source]]);
  // SAFETY: Item covers every JavaScript value, and readers check what they use.
  return (holder as Items).source;
};

export const tagOf = (value: Item) =>
  Object.prototype.toString.call(value).slice(8, -1);

export const isPrimitive = (value: Item): value is Primitive =>
  !Object.is(new Object(value), value);
/** A primitive string. String objects do not qualify. */
export const isString = (value: Item): value is string =>
  isPrimitive(value) && tagOf(value) === "String";
export const isNumeric = (value: Item): value is number =>
  isPrimitive(value) && tagOf(value) === "Number";
export const isBoolean = (value: Item): value is boolean =>
  value === true || value === false;
export const isMethod = (value: Item): value is Method =>
  !isPrimitive(value) && tagOf(value).endsWith("Function");
/** An object that was created with a literal, in this frame. */
export const isPlain = (value: Item): value is Items =>
  !isPrimitive(value) && Object.getPrototypeOf(value) === Object.prototype;
/** Any object that is not a function or a list. */
export const isItems = (value: Item): value is Items =>
  !isPrimitive(value) && !isMethod(value) && !Array.isArray(value);
export const isFailure = (value: Item): value is Error =>
  ["DOMError", "DOMException", "Error"].includes(tagOf(value));

/** Read a member without trusting the getter behind it. */
export const member = (host: Item, name: string): Item => {
  if (isPrimitive(host)) {
    return;
  }
  try {
    const holder = new Object(host);
    // SAFETY: Item covers every JavaScript value, and readers check what they use.
    return (holder as Items)[name];
  } catch {
    // The page can define getters that throw.
  }
};

export const stringOf = (value: Item) => (isString(value) ? value : undefined);
export const numericOf = (value: Item) =>
  isNumeric(value) ? value : undefined;
export const itemsOf = (value: Item): Items => (isItems(value) ? value : {});
export const arrayOf = (value: Item): Item[] =>
  Array.isArray(value) ? value : [];

/** Run instrumentation without ever breaking the page around it. */
export const guarded = <Result>(work: () => Result) => {
  try {
    return work();
  } catch {
    // The recorder gives up on this one event and the page goes on.
  }
};
