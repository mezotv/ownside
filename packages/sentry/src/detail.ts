import { isCallable } from "@ownside/core/callable";

export type Primitive =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined;
export type Callback = (...args: never[]) => void;
export interface Loose {
  [key: string]: Detail;
}
/** Any JavaScript value that a page can report, such as a thrown object. */
export type Detail =
  | Primitive
  | Callback
  | Loose
  | Detail[]
  | Date
  | RegExp
  | Error
  | Event
  | EventTarget;

const kind = (value: Detail) =>
  Object.prototype.toString.call(value).slice(8, -1);

/**
 * The object form of a value. Objects stay the same and other values are boxed. The
 * caller names the members it reads, all of which can be missing.
 */
export const objectOf = <View extends object = Loose, Item = Detail>(
  value: Item
): View => {
  const boxed = new Object(value);
  // SAFETY: Callers declare only optional members, or check the value first.
  return boxed as View;
};

/** Read a page value whose static type carries no information. */
export const inspect = <Item>(item: Item): Detail => {
  const holder: { item: Detail } = objectOf({ item });
  return holder.item;
};

export const isPrimitive = (value: Detail): value is Primitive =>
  !Object.is(new Object(value), value);
export const isString = (value: Detail): value is string =>
  isPrimitive(value) && kind(value) === "String";
export const isFinite = (value: Detail): value is number =>
  Number.isFinite(value);
export const isBoolean = (value: Detail): value is boolean =>
  value === true || value === false;
export const isPlain = (value: Detail): value is Loose =>
  kind(value) === "Object";
export const isPattern = (value: Detail): value is RegExp =>
  kind(value) === "RegExp";
export const isErrorEvent = (value: Detail): value is ErrorEvent =>
  kind(value) === "ErrorEvent";
export const isEvent = (value: Detail): value is Event =>
  "Event" in globalThis && value instanceof Event;
export const isElement = (value: Detail): value is Element =>
  "Element" in globalThis && value instanceof Element;

const errorKinds = new Set([
  "Error",
  "Exception",
  "DOMException",
  "WebAssembly.Exception",
]);
export const isError = (value: Detail): value is Error =>
  errorKinds.has(kind(value)) || value instanceof Error;
export const isDomError = (value: Detail): value is Error =>
  ["DOMError", "DOMException"].includes(kind(value));

/** Read one property. Getters on page objects can throw. */
export const member = (owner: Detail, key: string): Detail => {
  if (isPrimitive(owner)) {
    return undefined;
  }
  try {
    const record: Loose = objectOf(owner);
    return record[key];
  } catch {
    return undefined;
  }
};
export const textMember = (owner: Detail, key: string) => {
  const value = member(owner, key);
  return isString(value) ? value : undefined;
};

export const isThenable = <Result>(
  value: Result
): value is Extract<Result, PromiseLike<Awaited<Result>>> => {
  const candidate = inspect(value);
  return !isPrimitive(candidate) && isCallable(member(candidate, "then"));
};

export const functionName = (value: Detail) =>
  (isCallable(value) && textMember(value, "name")) || "<anonymous>";

export const constructorName = (value: Detail) => {
  const prototype = inspect(Object.getPrototypeOf(value));
  return textMember(member(prototype, "constructor"), "name");
};

/** Attach bookkeeping that enumeration and JSON must not reveal. */
export const hide = <Host extends object, Item>(
  host: Host,
  key: string,
  value: Item
) => {
  try {
    Object.defineProperty(host, key, {
      configurable: true,
      value,
      writable: true,
    });
  } catch {
    // A frozen page object cannot carry the mark.
  }
};

export type Pattern = string | RegExp | ((value: string) => boolean);
export const matches = (value: string, pattern: Pattern) => {
  if (isPattern(pattern)) {
    return pattern.test(value);
  }
  return isString(pattern) ? value.includes(pattern) : pattern(value);
};
export const matchesAny = (value: string, patterns: Iterable<Pattern> = []) =>
  [...patterns].some((pattern) => matches(value, pattern));

export const shorten = (text: string, limit: number) =>
  limit && text.length > limit ? `${text.slice(0, limit)}...` : text;

export const inspectRecord = <Item extends object>(item: Item): Loose =>
  objectOf(item);

/** Merge records down to a number of levels. Later values win. */
export const mergeLevels = <Item extends object>(
  base: Item,
  extra: Partial<Item> | undefined,
  levels = 2
): Item => {
  if (!extra) {
    return base;
  }
  const merged: Loose = { ...inspectRecord(base) };
  for (const [key, value] of Object.entries(inspectRecord(extra))) {
    const current = merged[key];
    merged[key] =
      levels > 1 && isPlain(value) && isPlain(current)
        ? { ...current, ...value }
        : value;
  }
  return objectOf(merged);
};
