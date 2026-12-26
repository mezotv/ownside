import { isMethod, isPrimitive, isString, itemsOf, tagOf } from "./items.js";
import type { Item, Items } from "./items.js";

const isContainer = (value: Item) =>
  Array.isArray(value) || tagOf(value) === "Object";

/** Whether two list items stand for the same entry. */
type Matches = (left: number, right: number) => boolean;

/** Pair up the entries of two lists by their longest common subsequence. */
const pairUp = (leftSize: number, rightSize: number, matches: Matches) => {
  const lengths = Array.from({ length: leftSize + 1 }, () =>
    Array.from<number>({ length: rightSize + 1 }).fill(0)
  );
  const at = (left: number, right: number) => lengths[left]?.[right] ?? 0;
  for (let left = 1; left <= leftSize; left += 1) {
    const row = lengths[left] ?? [];
    for (let right = 1; right <= rightSize; right += 1) {
      row[right] = matches(left - 1, right - 1)
        ? at(left - 1, right - 1) + 1
        : Math.max(at(left - 1, right), at(left, right - 1));
    }
  }
  const pairs = new Map<number, number>();
  let left = leftSize;
  let right = rightSize;
  while (left > 0 && right > 0) {
    if (matches(left - 1, right - 1)) {
      left -= 1;
      right -= 1;
      pairs.set(right, left);
    } else if (at(left, right - 1) > at(left - 1, right)) {
      right -= 1;
    } else {
      left -= 1;
    }
  }
  return pairs;
};

type Compare = (left: Item, right: Item) => Item;

const compareLists = (left: Item[], right: Item[], compare: Compare) => {
  const known = new Set(left);
  const byPosition = !right.some((item) => known.has(item));
  const matches: Matches = (first, second) => {
    const before = left[first];
    const after = right[second];
    if (before === after) {
      return true;
    }
    const comparable =
      (before === null || !isPrimitive(before)) &&
      (after === null || !isPrimitive(after));
    return comparable && byPosition && first === second;
  };
  const shorter = Math.min(left.length, right.length);
  let head = 0;
  while (head < shorter && matches(head, head)) {
    head += 1;
  }
  let tail = 0;
  while (
    tail + head < shorter &&
    matches(left.length - 1 - tail, right.length - 1 - tail)
  ) {
    tail += 1;
  }
  const result: Items = {};
  const nest = (first: number, second: number) => {
    const change = compare(left[first], right[second]);
    if (change !== undefined) {
      result[second] = change;
    }
  };
  for (let index = 0; index < head; index += 1) {
    nest(index, index);
  }
  for (let index = tail; index > 0; index -= 1) {
    nest(left.length - index, right.length - index);
  }
  const pairs = pairUp(
    left.length - head - tail,
    right.length - head - tail,
    (first, second) => matches(first + head, second + head)
  );
  const kept = new Set(pairs.values());
  for (let index = head; index < left.length - tail; index += 1) {
    if (!kept.has(index - head)) {
      result[`_${index}`] = [left[index], 0, 0];
    }
  }
  for (let index = head; index < right.length - tail; index += 1) {
    const partner = pairs.get(index - head);
    if (partner === undefined) {
      result[index] = [right[index]];
    } else {
      nest(partner + head, index);
    }
  }
  return Object.keys(result).length > 0 ? { ...result, _t: "a" } : undefined;
};

const compareRecords = (left: Items, right: Items, compare: Compare) => {
  const result: Items = {};
  for (const name of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const change = compare(left[name], right[name]);
    if (change !== undefined) {
      result[name] = change;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
};

/**
 * Describe how one state became another, in the delta format of jsondiffpatch. Equal
 * states give undefined.
 */
export const describeChange = (before: Item, after: Item) => {
  const open = new Map<Item, Item>();
  const compare = (left: Item, right: Item): Item => {
    if (left === right || isMethod(left) || isMethod(right)) {
      return;
    }
    if (left === undefined) {
      return [right];
    }
    if (right === undefined) {
      return [left, 0, 0];
    }
    if (left instanceof Date && right instanceof Date) {
      return left.getTime() === right.getTime() ? undefined : [left, right];
    }
    const isList = Array.isArray(left);
    if (
      !isContainer(left) ||
      !isContainer(right) ||
      isList !== Array.isArray(right) ||
      isString(left)
    ) {
      return Number.isNaN(left) && Number.isNaN(right)
        ? undefined
        : [left, right];
    }
    // Stop at a pair that contains itself.
    if (open.get(left) === right) {
      return;
    }
    open.set(left, right);
    const result =
      isList && Array.isArray(right)
        ? compareLists(left, right, compare)
        : compareRecords(itemsOf(left), itemsOf(right), compare);
    open.delete(left);
    return result;
  };
  return compare(before, after);
};
