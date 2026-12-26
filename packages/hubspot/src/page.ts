import type { Value } from "@ownside/core/values";

/** Whatever a page passes to the global function of an ad network. */
export type PageCommand = (...values: Value[]) => void;
/** Queues also hold `arguments` objects, which are lists only in part. */
export type PageQueue = (ArrayLike<Value> | Value)[];

/** Google's tags read `arguments` objects, and ignore lists. */
export const argumentsOf = function argumentsOf(
  ..._values: Value[]
): ArrayLike<Value> {
  // oxlint-disable-next-line prefer-rest-params -- Google's tags accept nothing else.
  return arguments;
};
