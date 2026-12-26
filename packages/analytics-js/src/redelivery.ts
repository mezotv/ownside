import { later } from "@ownside/core/client";

import { ContextCancelation, failureFrom } from "./cancelation.js";
import type { Failure } from "./cancelation.js";
import { EventContext } from "./context.js";
import { attempt } from "./pipeline.js";
import type { Plugin } from "./plugin.js";
import type { RetryQueue } from "./retry-queue.js";
import { isOffline } from "./timing.js";

/** A canceled event waits for another attempt only if it asks for one. */
const mayRetry = (failure: Failure) =>
  !(failure instanceof ContextCancelation) || failure.retry;
const offer = async <Client>(
  context: EventContext,
  plugin: Plugin<Client>,
  signal: AbortSignal
) => {
  try {
    return await attempt(context, plugin, signal);
  } catch (error) {
    // Middleware cancelations arrive as exceptions.
    return failureFrom(error);
  }
};

/** Offer every waiting event to a destination again. Failures wait longer. */
export const drainQueue = async <Client>(
  queue: RetryQueue,
  plugin: Plugin<Client>,
  signal: AbortSignal
) => {
  const failed: EventContext[] = [];
  while (queue.length && !isOffline()) {
    const context = queue.pop();
    if (context) {
      // oxlint-disable-next-line no-await-in-loop -- Events keep their order.
      const result = await offer(context, plugin, signal);
      if (!(result instanceof EventContext) && mayRetry(result)) {
        failed.push(context);
      }
    }
  }
  for (const context of failed) {
    queue.pushWithBackoff(context);
  }
};

/**
 * Drain a destination's own queue after a random delay, until it is empty. The
 * delay keeps many open tabs from sending at the same moment.
 */
export const redelivery = <Client>(
  queue: RetryQueue,
  plugin: Plugin<Client>,
  {
    delay,
    isReady = () => true,
    signal,
  }: { delay: () => number; isReady?: () => boolean; signal: AbortSignal }
) => {
  let scheduled = false;
  const schedule = () => {
    if (scheduled || signal.aborted) {
      return;
    }
    scheduled = true;
    later(signal, delay(), async () => {
      try {
        if (isReady()) {
          await drainQueue(queue, plugin, signal);
        }
      } finally {
        scheduled = false;
        if (queue.todo) {
          schedule();
        }
      }
    });
  };
  queue.onReady ??= schedule;
  return schedule;
};
