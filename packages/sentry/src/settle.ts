import { isCallable } from "@ownside/core/callable";

import { inspect, isPrimitive, member, objectOf } from "./detail.js";
import type { Detail } from "./detail.js";

export type Eventually<Result> = Result | PromiseLike<Result>;

/** Give the promise when a value is one. Other values give undefined. */
export const promised = <Result>(
  value: Eventually<Result>
): PromiseLike<Result> | undefined => {
  const candidate = inspect(value);
  return !isPrimitive(candidate) && isCallable(member(candidate, "then"))
    ? objectOf(value)
    : undefined;
};

const follow = async <Input, Output>(
  waiting: PromiseLike<Input>,
  next: (value: Input) => Eventually<Output>
): Promise<Output> => next(await waiting);

/**
 * Continue at once when the value is ready. An event must reach the network in the
 * same task as its capture when nothing asynchronous takes part, because the page
 * can be on its way out.
 */
export const chain = <Input, Output>(
  value: Eventually<Input>,
  next: (value: Input) => Eventually<Output>
): Eventually<Output> => {
  const waiting = promised(value);
  // SAFETY: A value that is not a promise is the input itself.
  return waiting ? follow(waiting, next) : next(value as Input);
};

const settled = async <Result>(
  waiting: PromiseLike<Result>,
  fallback: (reason: Detail) => Result
) => {
  try {
    return await waiting;
  } catch (error) {
    return fallback(inspect(error));
  }
};
/** Run a page callback. A throw or a rejection gives the fallback instead. */
export const guarded = <Result>(
  run: () => Eventually<Result>,
  fallback: (reason: Detail) => Result
): Eventually<Result> => {
  try {
    const result = run();
    const waiting = promised(result);
    return waiting ? settled(waiting, fallback) : result;
  } catch (error) {
    return fallback(inspect(error));
  }
};

type EndHandler = (failed: boolean, reason?: Detail) => void;
const reportEnd = async <Result>(
  waiting: PromiseLike<Result>,
  onEnd: EndHandler
) => {
  try {
    await waiting;
  } catch (error) {
    onEnd(true, inspect(error));
    return;
  }
  onEnd(false);
};
/** Watch how a callback ends and pass its result through unchanged. */
export const observe = <Result>(
  run: () => Result,
  onEnd: EndHandler
): Result => {
  let result: Result;
  try {
    result = run();
  } catch (error) {
    onEnd(true, inspect(error));
    throw error;
  }
  const waiting = promised(result);
  if (waiting) {
    void reportEnd(waiting, onEnd);
  } else {
    onEnd(false);
  }
  return result;
};
