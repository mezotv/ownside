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

import { createBatch } from "./batch.js";
import { Sender } from "./sender.js";

export const destinationName = "Hightouch.io";
export const defaultHost = "us-east-1.hightouch-events.com";

const isTemporary = (status: number) =>
  status === 408 || status === 429 || (status >= 500 && status < 600);

/** Set once the destination exists. */
interface Redelivery {
  schedule?: () => void;
}

/** Send events to the collection endpoint and keep those that fail for later. */
export const hightouchDestination = (
  client: AnalyticsClient,
  settings: Fields,
  isLeaving: () => boolean
): Plugin<AnalyticsClient> => {
  const { options, signal } = client;
  const base = `${textOf(settings.protocol) ?? "https"}://${
    textOf(settings.apiHost) ?? defaultHost
  }`;
  const queue = new RetryQueue(client.queue.queue.maxAttempts, signal);
  const inFlight = new Set<EventContext>();
  const saved = options.disableClientPersistence
    ? undefined
    : persistQueue(
        queue,
        `${textOf(settings.apiKey) ?? ""}:dest-${destinationName}`,
        signal,
        undefined,
        () => [...inFlight]
      );
  const sender = new Sender(signal);
  const batch = createBatch(base, settings, sender, signal);
  const { config } = fieldsOf(settings.deliveryStrategy);
  const keepalive = Boolean(fieldsOf(config).keepalive);
  const retry: Redelivery = {};

  /** Follow one request until the event arrived, waits again or is given up. */
  const settle = async (
    context: EventContext,
    request: Promise<Response>
  ): Promise<void> => {
    try {
      const { ok, status } = await request;
      if (ok) {
        saved?.acknowledge(context);
      } else if (isTemporary(status)) {
        const reason = new Error(
          `HTTP ${status} for message ${context.event.messageId}`
        );
        if (options.retryQueue) {
          throw reason;
        }
        context.setFailedDelivery({ reason });
        context.log("error", reason.message);
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (queue.pushWithBackoff(context)) {
        retry.schedule?.();
      } else {
        context.setFailedDelivery({
          reason: error instanceof Error ? error : new Error(String(error)),
        });
      }
    } finally {
      inFlight.delete(context);
    }
  };

  const plugin: Plugin<AnalyticsClient> = {
    isLoaded: () => true,
    load: () => Promise.resolve(),
    name: destinationName,
    type: "after",
    version: "0.1.0",
    ...everyEvent(async (context) => {
      if (isLeaving()) {
        saved?.checkpoint(context);
      }
      if (isOffline()) {
        queue.push(context);
        retry.schedule?.();
        return context;
      }
      inFlight.add(context);
      const payload = createPayload(
        client,
        context,
        destinationName,
        settings,
        false
      );
      await (batch
        ? batch.add(payload, (request) => settle(context, request))
        : settle(
            context,
            sender.post(
              `${base}/v1/${context.event.type}`,
              JSON.stringify(payload),
              keepalive
            )
          ));
      return context;
    }),
  };
  if (batch) {
    plugin.flush = batch.flush;
  }
  retry.schedule = redelivery(queue, plugin, {
    delay: () => 5000 * Math.random(),
    signal,
  });
  if (queue.todo) {
    retry.schedule();
  }
  return plugin;
};
