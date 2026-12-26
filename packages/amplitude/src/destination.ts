import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Diagnostics } from "./diagnostics.js";
import type { AmplitudeEvent, Result } from "./events.js";
import type { DestinationPlugin } from "./plugin.js";
import { unsentKey } from "./settings.js";
import type { Settings } from "./settings.js";
import type { Response } from "./transport.js";

interface Item {
  attempts: number;
  event: AmplitudeEvent;
  resolve: (result: Result) => void;
  /** Wait this long before the next attempt. 0 is ready. */
  timeout: number;
}
const retryDelay = 1000;
const throttleDelay = 30_000;

const isEvent = (value: Value): value is AmplitudeEvent =>
  isFields(value) && textOf(value.event_type) !== undefined;
const describe = (response: Response) => JSON.stringify(response.body, null, 2);
const errorOf = (response: Response) => textOf(response.body?.error) ?? "";
const withoutExtra = (event: AmplitudeEvent): Fields =>
  Object.fromEntries(Object.entries(event).filter(([key]) => key !== "extra"));
/** Positions of events that the service refused, from the several lists it returns. */
const refusedIndexes = ({ body = {} }: Response) =>
  new Set([
    ...[
      body.eventsWithInvalidFields,
      body.eventsWithMissingFields,
      body.eventsWithInvalidIdLengths,
    ].flatMap((group) => Object.values(fieldsOf(group)).flat()),
    ...listOf(body.silencedEvents),
  ]);

/** The size is halved after a refusal, so it can be a fraction. */
const inBatches = (items: Item[], size: number) => {
  const batches: Item[][] = [];
  for (const [index, item] of items.entries()) {
    (batches[Math.floor(index / size)] ??= []).push(item);
  }
  return batches;
};

/** Collects events, sends them in batches and keeps them until the service accepts them. */
export class Destination implements DestinationPlugin {
  readonly name = "amplitude";
  readonly type = "destination";
  readonly #diagnostics: Diagnostics;
  readonly #settings: Settings;
  readonly #storageKey: string;
  #isFlushing = false;
  #queue: Item[] = [];
  #scheduled: { cancel: () => void; delay: number } | undefined;

  constructor(settings: Settings, diagnostics: Diagnostics) {
    this.#settings = settings;
    this.#diagnostics = diagnostics;
    this.#storageKey = unsentKey(settings.apiKey);
  }

  async setup() {
    const unsent = await this.#settings.storageProvider.get(this.#storageKey);
    for (const event of listOf(unsent).filter(isEvent)) {
      this.execute(event);
    }
  }
  execute(event: AmplitudeEvent) {
    event.insert_id ||= randomId();
    const { promise, resolve } = Promise.withResolvers<Result>();
    this.#queue.push({ attempts: 0, event, resolve, timeout: 0 });
    this.#schedule(this.#settings.flushIntervalMillis);
    this.#save();
    return promise;
  }

  /** Send every waiting event. Scheduled flushes try refused events again. */
  async flush(shouldRetry = false) {
    const { loggerProvider, offline } = this.#settings;
    const isScheduled = this.#scheduled !== undefined;
    this.#scheduled = undefined;
    if (offline) {
      loggerProvider.debug("Skipping flush while offline.");
      return;
    }
    if (this.#isFlushing) {
      loggerProvider.debug(
        "Skipping flush because previous flush has not resolved."
      );
      return;
    }
    this.#isFlushing = isScheduled || shouldRetry;
    const ready = this.#queue.filter(({ timeout }) => timeout === 0);
    const size = Math.max(this.#settings.flushQueueSize, 1);
    await this.#sendAll(inBatches(ready, size), shouldRetry);
    if (this.#settings.signal.aborted) {
      return;
    }
    this.#isFlushing = false;
    this.#scheduleItems(this.#queue);
  }

  /** One request after the other keeps events in order. */
  async #sendAll([batch, ...rest]: Item[][], shouldRetry: boolean) {
    if (!batch || this.#settings.signal.aborted) {
      return;
    }
    await this.#send(batch, shouldRetry);
    await this.#sendAll(rest, shouldRetry);
  }

  #schedule(delay: number) {
    const current = this.#scheduled;
    if (this.#settings.offline || (current && delay <= current.delay)) {
      return;
    }
    current?.cancel();
    const cancel = later(this.#settings.signal, delay, () => {
      for (const item of this.#queue) {
        item.timeout = 0;
      }
      this.flush(true);
    });
    this.#scheduled = { cancel, delay };
  }
  #scheduleItems(items: Item[]) {
    for (const { timeout } of items) {
      this.#schedule(timeout || this.#settings.flushIntervalMillis);
    }
  }

  async #send(items: Item[], shouldRetry: boolean) {
    const settings = this.#settings;
    if (!settings.apiKey) {
      this.#finish(items, 400, "Event rejected due to missing API key");
      return;
    }
    const payload: Fields = {
      api_key: settings.apiKey,
      client_upload_time: new Date().toISOString(),
      events: items.map(({ event }) => withoutExtra(event)),
      options: { min_id_length: settings.options.minIdLength },
      request_metadata: settings.requestMetadata,
    };
    settings.requestMetadata = { sdk: { metrics: { histogram: {} } } };
    const response = await this.#deliver(items, payload);
    if (this.#settings.signal.aborted) {
      return;
    }
    if (response === null) {
      this.#finish(items, 0, "Unexpected error occurred");
    } else if (shouldRetry || response === undefined) {
      this.#handle(response ?? { status: "failed", statusCode: 0 }, items);
    } else {
      const detail =
        response.body === undefined ? "" : `: ${describe(response)}`;
      this.#finish(items, response.statusCode, `${response.status}${detail}`);
    }
  }
  /** Undefined means that the network failed. */
  async #deliver(items: Item[], payload: Fields) {
    const { compresses, loggerProvider, signal, transportProvider, uploadUrl } =
      this.#settings;
    try {
      return await transportProvider.send(
        uploadUrl,
        payload,
        compresses,
        signal
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      loggerProvider.error(message);
      this.#diagnostics.record(
        "analytics.events.unsuccessful.from.catch.error",
        { events: items.map(({ event }) => event.event_type), message }
      );
    }
  }

  #handle(response: Response, items: Item[]) {
    const { status, statusCode } = response;
    if (status === "success") {
      this.#finish(items, statusCode, "Event tracked successfully");
      return;
    }
    this.#diagnostics.record("analytics.events.unsuccessful", {
      body: describe(response),
      code: statusCode,
      events: items.map(({ event }) => event.event_type),
      status,
    });
    switch (status) {
      case "invalid": {
        this.#handleInvalid(response, items);
        break;
      }
      case "payload_too_large": {
        this.#handleTooLarge(response, items);
        break;
      }
      case "rate_limit": {
        this.#handleLimited(response, items);
        break;
      }
      default: {
        this.#settings.loggerProvider.warn(
          `{code: 0, error: "Status '${status}' provided for ${items.length} events"}`
        );
        for (const item of items) {
          item.timeout = item.attempts * retryDelay;
        }
        this.#retry(items);
      }
    }
  }
  #handleInvalid(response: Response, items: Item[]) {
    const error = errorOf(response);
    if (response.body?.missingField || error.startsWith("Invalid API key")) {
      this.#finish(items, response.statusCode, error);
      return;
    }
    const refused = refusedIndexes(response);
    this.#finish(
      items.filter((_, index) => refused.has(index)),
      response.statusCode,
      error
    );
    this.#retry(
      items.filter((_, index) => !refused.has(index)),
      response
    );
  }
  #handleTooLarge(response: Response, items: Item[]) {
    if (items.length === 1) {
      this.#finish(items, response.statusCode, errorOf(response));
      return;
    }
    this.#settings.flushQueueSize /= 2;
    this.#retry(items, response);
  }
  #handleLimited(response: Response, items: Item[]) {
    const { body = {} } = response;
    const users = Object.keys(fieldsOf(body.exceededDailyQuotaUsers));
    const devices = Object.keys(fieldsOf(body.exceededDailyQuotaDevices));
    const throttled = new Set(listOf(body.throttledEvents));
    const isOverQuota = ({ event }: Item) =>
      users.includes(event.user_id ?? "") ||
      devices.includes(event.device_id ?? "");
    for (const [index, item] of items.entries()) {
      if (throttled.has(index)) {
        item.timeout = throttleDelay;
      }
    }
    this.#finish(
      items.filter(isOverQuota),
      response.statusCode,
      errorOf(response)
    );
    this.#retry(
      items.filter((item) => !isOverQuota(item)),
      response
    );
  }

  #retry(items: Item[], response?: Response) {
    if (response && items.length > 0) {
      this.#settings.loggerProvider.warn(describe(response));
    }
    const remaining = items.filter((item) => {
      item.attempts += 1;
      return item.attempts < this.#settings.flushMaxRetries;
    });
    this.#finish(
      items.filter((item) => !remaining.includes(item)),
      500,
      "Event rejected due to exceeded retry count"
    );
    this.#scheduleItems(remaining);
  }
  #finish(items: Item[], code: number, message: string) {
    if (items.length === 0) {
      return;
    }
    if (code >= 200 && code < 300) {
      this.#diagnostics.increment("analytics.events.sent", items.length);
    } else {
      this.#diagnostics.increment("analytics.events.dropped", items.length);
      this.#diagnostics.record("analytics.events.dropped", {
        code,
        events: items.map(({ event }) => event.event_type),
        message,
      });
    }
    const finished = new Set(items.map(({ event }) => event.insert_id));
    this.#queue = this.#queue.filter(
      ({ event }) => !finished.has(event.insert_id)
    );
    this.#save();
    for (const { event, resolve } of items) {
      resolve({ code, event, message });
    }
  }
  #save() {
    if (this.#settings.signal.aborted) {
      return;
    }
    this.#settings.storageProvider.set(
      this.#storageKey,
      this.#queue.map(({ event }) => event)
    );
  }
}
