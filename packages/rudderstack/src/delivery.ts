import { pendingWork } from "@ownside/core/client";

import { toBase64 } from "./cipher.js";
import type { Reply, Requests } from "./http.js";
import { errorOf } from "./logger.js";
import type { ErrorReport, Logger } from "./logger.js";
import { RetryQueue, queueEngine } from "./retry-queue.js";
import type { Attempt, Done } from "./retry-queue.js";
import type { Transport } from "./settings.js";
import {
  fieldsOf,
  isPresent,
  isText,
  merge,
  serializeEvent,
} from "./values.js";
import type { Fields, Value } from "./values.js";

export interface DeliverySetup {
  dataPlaneUrl: string;
  logger: Logger;
  options: Fields;
  report: ErrorReport;
  requests: Requests;
  signal: AbortSignal;
  transport: Transport;
  writeKey: string;
}

const now = () => new Date().toISOString();
const eventOf = (item: Value) => fieldsOf(item).event;
const headersOf = (item: Value) => ({
  AnonymousId: String(fieldsOf(fieldsOf(item).headers).AnonymousId ?? ""),
});
const single = (path: string) => path.replaceAll(/\/{2,}/gu, "/");
const eventAddress = (dataPlaneUrl: string, type: string) => {
  const base = new URL(dataPlaneUrl);
  return new URL(single(`${base.pathname}/v1/${type}`), base).href;
};

const batchBody = (items: Value[], sentAt: string) =>
  serializeEvent({
    batch: items.map((item) => ({ ...fieldsOf(eventOf(item)), sentAt })),
    sentAt,
  });

const eventLimit = 32_768;
const checkSize = (event: Fields, logger: Logger) => {
  const size = serializeEvent(event).length;
  if (size > eventLimit) {
    logger.warn(
      `QueueUtilities:: The size of the event payload (${size} bytes) exceeds the maximum limit of ${eventLimit} bytes. Events with large payloads may be dropped in the future. Please review your instrumentation to ensure that event payloads are within the size limit.`
    );
  }
};

/** Other client errors stay the same when the request repeats. */
export const isTransient = (status: number) =>
  status === 429 || status < 400 || status >= 500;

const attemptHeaders = (attempt: Attempt) => ({
  ...(attempt.reclaimed && { "Rsa-Recovered": "true" }),
  ...(attempt.retryAttemptNumber > 0 && {
    "Rsa-Retry-Attempt": String(attempt.retryAttemptNumber),
    "Rsa-Retry-Reason": attempt.retryReason,
    "Rsa-Since-First-Attempt": String(attempt.timeSinceFirstAttempt),
    "Rsa-Since-Last-Attempt": String(attempt.timeSinceLastAttempt),
  }),
});
const describeFailure = (
  { error, status }: Reply,
  attempt: Attempt,
  logger: Logger
) => {
  const text = `XhrQueuePlugin:: Failed to deliver event(s). Cause: ${error?.message ?? "Unknown"}.`;
  const dropped = "The event(s) will be dropped.";
  const { maxRetryAttempts, retryAttemptNumber } = attempt;
  if (!isTransient(status)) {
    logger.error(`${text} ${dropped}`);
  } else if (attempt.willBeRetried) {
    logger.warn(
      `${text} The event(s) will be retried.${
        retryAttemptNumber > 0
          ? ` Retry attempt ${retryAttemptNumber} of ${maxRetryAttempts}.`
          : ""
      }`
    );
  } else {
    logger.error(`${text} Retries exhausted (${maxRetryAttempts}). ${dropped}`);
  }
};

const createRequestQueue = (
  setup: DeliverySetup,
  track: (work: Promise<void>) => Promise<void>
) => {
  const { dataPlaneUrl, logger, options, requests, writeKey } = setup;
  const send = async (item: Value, done: Done, attempt: Attempt) => {
    const sentAt = now();
    const items = Array.isArray(item) ? item : undefined;
    const reply = await requests.send(
      items ? eventAddress(dataPlaneUrl, "batch") : String(fieldsOf(item).url),
      {
        body: items
          ? batchBody(items, sentAt)
          : serializeEvent({ ...fieldsOf(eventOf(item)), sentAt }),
        headers: {
          ...headersOf(items ? items[0] : item),
          SentAt: sentAt,
          ...attemptHeaders(attempt),
        },
        method: "POST",
        timeout: 30_000,
      }
    );
    if (!reply.error) {
      done();
      return;
    }
    if (setup.signal.aborted) {
      return;
    }
    describeFailure(reply, attempt, logger);
    const answered = reply.status ? `server-${reply.status}` : "client-network";
    done(
      isTransient(reply.status)
        ? { reason: reply.timedOut ? "client-timeout" : answered }
        : undefined
    );
  };
  return new RetryQueue({
    engine: queueEngine(setup.signal),
    logger,
    name: `rudder_${writeKey}`,
    options: merge(
      {
        backoffFactor: 2,
        backoffJitter: 0.2,
        maxAttempts: 30,
        maxItems: 100,
        maxRetryDelay: 540_000,
        minRetryDelay: 1000,
      },
      fieldsOf(options.queueOptions)
    ),
    process: (item, done, attempt) => {
      track(send(item, done, attempt));
    },
    report: setup.report,
    signal: setup.signal,
    sizeOf: (items) => batchBody(items, now()).length,
  });
};
const beaconPath = "/beacon/v1/batch";
const beaconAddress = (
  { dataPlaneUrl, logger, writeKey }: DeliverySetup,
  given: Value
) => {
  const base = new URL(dataPlaneUrl);
  const address = (path: string) => single(`${base.pathname}/${path}`);
  const isValid = (path: string) => {
    const wanted = address(path);
    if (!path.replaceAll("/", "").trim() || !URL.canParse(wanted, base)) {
      return false;
    }
    const { hash, pathname, search } = new URL(wanted, base);
    return pathname === wanted && !search && !hash;
  };
  const isCustom = isText(given) && isValid(given);
  if (isPresent(given) && !isCustom) {
    logger.warn(
      `BeaconQueuePlugin:: The beacon queue delivery path "${isText(given) ? given : "[non-string value]"}" is invalid. It must be a URL path without a query, a fragment, or "." and ".." segments. Using the default path "${beaconPath}".`
    );
  }
  const path = address(isCustom ? given : beaconPath);
  return new URL(`${path}?writeKey=${writeKey}`, base).href;
};

const bodyOf = (items: Value[]) =>
  new Blob([batchBody(items, now())], { type: "text/plain" });
const createBeaconQueue = (setup: DeliverySetup) => {
  const { logger, options, report, signal, writeKey } = setup;
  const given = fieldsOf(options.beaconQueueOptions);
  const address = beaconAddress(setup, given.deliveryPath);
  const source = "BeaconQueuePlugin";
  const refused = `Failed to send events batch data to the browser's beacon queue for URL ${address}.`;
  return new RetryQueue({
    engine: queueEngine(setup.signal),
    logger,
    name: `rudder_beacon_${writeKey}`,
    options: {
      batch: {
        enabled: true,
        flushInterval: given.flushQueueInterval ?? 600_000,
        maxItems: given.maxItems ?? 10,
        maxSize: 65_536,
      },
    },
    process(item, done, { isPageAccessible }) {
      logger.debug(`${source}:: Sending events to data plane.`);
      try {
        const body = bodyOf(Array.isArray(item) ? item : [item]);
        if (navigator.sendBeacon(address, body)) {
          done();
        } else if (isPageAccessible) {
          logger.error(`${source}:: ${refused} The event(s) will be dropped.`);
          done();
        } else {
          // The next page finds the unfinished item and sends it.
          logger.warn(
            `${source}:: ${refused} The event(s) will be retried as the current page is being unloaded.`
          );
        }
      } catch (error) {
        report(source, refused, errorOf(error));
        done();
      }
    },
    report,
    signal,
    sizeOf: (items) => bodyOf(items).size,
  });
};

/** Sends events to the data plane of the account. */
export const createDelivery = (setup: DeliverySetup) => {
  const { dataPlaneUrl, logger, transport } = setup;
  const { settled, track } = pendingWork();
  const usesBeacon = transport === "BeaconQueue";
  const queue = usesBeacon
    ? createBeaconQueue(setup)
    : createRequestQueue(setup, track);
  return {
    add(event: Fields) {
      event.sentAt = now();
      checkSize(event, logger);
      queue.add(
        usesBeacon
          ? { event }
          : {
              event,
              headers: { AnonymousId: toBase64(String(event.anonymousId)) },
              url: eventAddress(dataPlaneUrl, String(event.type)),
            }
      );
    },
    async flush() {
      queue.flushBatch();
      await settled();
    },
    queue,
  };
};
export type Delivery = ReturnType<typeof createDelivery>;
