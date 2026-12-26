import { isFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

/** Compare JSON data by value. */
export const isEqual = (left: Value, right: Value): boolean => {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => isEqual(item, right[index]))
    );
  }
  if (isFields(left) && isFields(right)) {
    const names = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...names].every((name) => isEqual(left[name], right[name]));
  }
  return left === right;
};
