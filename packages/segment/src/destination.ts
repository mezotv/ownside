import type { AnalyticsClient } from "@ownside/analytics-js/client";
import type { EventContext } from "@ownside/analytics-js/context";
import { createPayload } from "@ownside/analytics-js/payload";
import { everyEvent } from "@ownside/analytics-js/plugin";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { redelivery } from "@ownside/analytics-js/redelivery";
import { persistQueue, RetryQueue } from "@ownside/analytics-js/retry-queue";
import { isOffline } from "@ownside/analytics-js/timing";
import { fieldsOf, textOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";

import { Batch } from "./batch.js";
import {
  createPolicy,
  parseRequestOptions,
  post,
  responseError,
} from "./http.js";
import { NonRetryableError } from "./non-retryable.js";
import { RateLimitError } from "./rate-limit.js";

export const destinationName = "Segment.io";
const defaultHost = "api.segment.io/v1";

export interface SegmentDestination extends Plugin<AnalyticsClient> {
  metadata: { apiHost: string; protocol: string; writeKey: string };
}

/** Set once the destination exists. */
interface Redelivery {
  schedule?: () => void;
}

/** Send events to the collection endpoint and keep those that fail for later. */
export const segmentDestination = (
  client: AnalyticsClient,
  settings: Fields,
  account: Fields
): SegmentDestination => {
  const { options, signal } = client;
  const writeKey = textOf(settings.apiKey) ?? "";
  const apiHost = textOf(settings.apiHost) ?? defaultHost;
  const protocol = textOf(settings.protocol) ?? "https";
  const base = `${protocol}://${apiHost}`;
  const policy = createPolicy(
    fieldsOf(settings.httpConfig),
    fieldsOf(account.httpConfig)
  );
  const queue = new RetryQueue(client.queue.queue.maxAttempts, signal);
  const inFlight = new Set<EventContext>();
  const rateLimits = new WeakMap<EventContext, number>();
  // This listener has to run before the queue is saved.
  window.addEventListener(
    "pagehide",
    () => {
      queue.push(...inFlight);
      inFlight.clear();
    },
    { signal }
  );
  if (!options.disableClientPersistence) {
    persistQueue(queue, `${writeKey}:dest-${destinationName}`, signal);
  }
  if (options.retryQueue !== false) {
    queue.maxAttempts = policy.retries;
  }
  const { config, strategy } = fieldsOf(settings.deliveryStrategy);
  const request = parseRequestOptions(fieldsOf(config));
  const batch =
    strategy === "batching"
      ? new Batch(base, fieldsOf(config), policy, signal)
      : undefined;

  const fail = (context: EventContext, reason: Error) => {
    context.setFailedDelivery({ reason });
    client.emit("error", { code: "delivery_failure", ctx: context, reason });
  };
  const deliver = async (
    context: EventContext,
    payload: Fields,
    attempts: number
  ) => {
    const address = `${base}/${context.event.type.charAt(0)}`;
    const response = await post(address, payload, {
      attempts,
      options: request,
      signal,
    });
    const error = responseError(response, policy);
    if (error) {
      throw error;
    }
  };
  const recover = (context: EventContext, error: Error) => {
    context.log("error", "Error sending event", error);
    if (error instanceof NonRetryableError) {
      fail(context, error);
    } else if (error instanceof RateLimitError) {
      const count = (rateLimits.get(context) ?? 0) + 1;
      rateLimits.set(context, count);
      if (count > policy.rateLimits) {
        fail(context, error);
      } else {
        queue.pushWithDelay(context, error.delay);
      }
    } else {
      queue.pushWithBackoff(context);
    }
  };

  const retry: Redelivery = {};
  const plugin: SegmentDestination = {
    isLoaded: () => true,
    load: () => Promise.resolve(),
    metadata: { apiHost, protocol, writeKey },
    name: destinationName,
    type: "destination",
    version: "0.1.0",
    ...everyEvent(async (context) => {
      if (isOffline()) {
        queue.push(context);
        retry.schedule?.();
        return context;
      }
      inFlight.add(context);
      const attempts = queue.attempts(context);
      if (attempts >= queue.maxAttempts) {
        inFlight.delete(context);
        fail(
          context,
          new Error(
            `Retry attempts exhausted (${attempts}/${queue.maxAttempts})`
          )
        );
        return context;
      }
      const payload = createPayload(client, context, destinationName, settings);
      if (batch) {
        batch.add(payload);
        inFlight.delete(context);
        return context;
      }
      try {
        await deliver(context, payload, attempts);
      } catch (error) {
        if (!signal.aborted) {
          recover(
            context,
            error instanceof Error ? error : new Error(String(error))
          );
          retry.schedule?.();
        }
      } finally {
        inFlight.delete(context);
      }
      return context;
    }),
  };
  if (batch) {
    plugin.flush = batch.flush;
  }
  retry.schedule = redelivery(queue, plugin, {
    delay: () => 500 * Math.random() + 100,
    signal,
  });
  if (queue.todo) {
    retry.schedule?.();
  }
  return plugin;
};
