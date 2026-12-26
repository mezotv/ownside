import {
  guarded,
  isFailure,
  isMethod,
  isPrimitive,
  member,
  tagOf,
} from "./items.js";
import type { Item, Items } from "./items.js";

const characterBytes = 2;
const booleanBytes = 4;
const numberBytes = 8;

const inherits = (value: Item, name: string) =>
  isMethod(member(Object.getPrototypeOf(value), name));

interface Collection extends Items {
  toJSON: () => Item;
}
const isCollection = (value: Item): value is Collection =>
  tagOf(value) === "Object" &&
  inherits(value, "toJS") &&
  inherits(value, "toJSON");

/** The replacement for a value that cannot be copied, or the value to copy instead. */
const simplify = (value: Item): Item => {
  if (isFailure(value)) {
    return `${value.constructor.name}: ${value.message || value.name}`;
  }
  // Immutable collections convert themselves to plain data.
  if (isCollection(value)) {
    return value.toJSON();
  }
  return value;
};

/**
 * Copy page data into plain values before it is queued, so later changes by the page do
 * not alter the event. Shared and circular references survive. The size is an estimate
 * of the memory that the copy holds.
 */
export const clean = (root: Item) => {
  let size = 0;
  const copies = new Map<Item, Item>();
  const counted = new Set<Item>();
  /** The copy names equal values once, so only the first one takes memory. */
  const count = (value: Item, bytes: number) => {
    if (!counted.has(value)) {
      counted.add(value);
      size += bytes;
    }
  };
  const copy = (source: Item): Item => {
    if (source === null || source === undefined) {
      return source;
    }
    const known = copies.get(source);
    if (known !== undefined) {
      return known;
    }
    const value = simplify(source);
    const tag = tagOf(value);
    if (tag === "String") {
      const text = String(value);
      count(source, text.length * characterBytes);
      return text;
    }
    if (tag === "Boolean") {
      count(source, booleanBytes);
      return value;
    }
    if (tag === "Number" || tag === "Date") {
      count(source, numberBytes);
      return value;
    }
    if (tag !== "Object" && tag !== "Array" && tag !== "Array Iterator") {
      return `[object ${tag}]`;
    }
    if (isPrimitive(value)) {
      return value;
    }
    const list: Item[] = [];
    const record: Items = {};
    const target = Array.isArray(value) ? list : record;
    copies.set(source, target);
    guarded(() => {
      for (const [name, property] of Object.entries(
        Object.getOwnPropertyDescriptors(value)
      )) {
        if (property.enumerable) {
          size += name.length * characterBytes;
          Object.assign(target, {
            [name]: copy(property.get ? "[object Getter]" : property.value),
          });
        }
      }
      if (Array.isArray(value)) {
        list.length = value.length;
      }
    });
    return target;
  };
  const result = guarded(() => copy(root)) ?? {};
  return { size, value: result };
};
