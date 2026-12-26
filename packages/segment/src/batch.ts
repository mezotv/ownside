import { fieldsOf, isNumber } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import {
  backoffDelay,
  parseRequestOptions,
  post,
  responseError,
} from "./http.js";
import type { HttpPolicy, RequestOptions } from "./http.js";
import { NonRetryableError } from "./non-retryable.js";
import { RateLimitError } from "./rate-limit.js";

const encoder = new TextEncoder();
const kilobytes = (value: Fields | Fields[]) =>
  encoder.encode(JSON.stringify(value)).length / 1024;
const largestBatch = 450;
const largestKeepalive = 54;
const unloadChunk = 64;

/** As many events as one request can hold. At least one is always sent. */
const splitBatch = (events: Fields[]) => {
  let count = Math.min(events.length, 1);
  while (
    count < events.length &&
    kilobytes(events.slice(0, count + 1)) < largestBatch
  ) {
    count += 1;
  }
  return { batch: events.slice(0, count), remaining: events.slice(count) };
};

/** Start another request once the current one holds 64 KB. */
const unloadChunks = (events: Fields[]) => {
  const chunks: Fields[][] = [];
  for (const event of events) {
    const last = chunks.at(-1);
    if (last && kilobytes(last) < unloadChunk) {
      last.push(event);
    } else {
      chunks.push([event]);
    }
  }
  return chunks;
};

export interface Batching {
  add: (event: Fields) => void;
  flush: () => Promise<void>;
}

/** Collect events and send them together when there are enough or time is up. */
export class Batch implements Batching {
  readonly #address: string;
  #busy = false;
  #events: Fields[] = [];
  #hidden = false;
  readonly #limits: { retries: number; size: number; timeout: number };
  readonly #options: RequestOptions;
  readonly #policy: HttpPolicy;
  #retry = { backoff: 0, pending: false, rateLimited: 0, rateLimits: 0 };
  #sent = 0;
  readonly #signal: AbortSignal;
  #scheduled = false;
  #wait = 0;

  constructor(
    address: string,
    config: Fields,
    policy: HttpPolicy,
    signal: AbortSignal
  ) {
    const { maxRetries, size, timeout } = config;
    this.#address = `${address}/b`;
    this.#limits = {
      retries: isNumber(maxRetries) ? maxRetries : policy.retries,
      size: isNumber(size) ? size : 10,
      timeout: isNumber(timeout) ? timeout : 5000,
    };
    this.#options = parseRequestOptions(config);
    this.#policy = policy;
    this.#signal = signal;
    let left = false;
    window.addEventListener(
      "pagehide",
      () => {
        if (!left) {
          left = true;
          this.#hide(true);
        }
      },
      { signal }
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        const hidden = document.visibilityState === "hidden";
        if (hidden && left) {
          return;
        }
        left = hidden;
        this.#hide(hidden);
      },
      { signal }
    );
    signal.addEventListener("abort", () => (this.#events = []), { once: true });
  }

  readonly add = (event: Fields) => {
    this.#events.push(event);
    if (this.#retry.pending) {
      return;
    }
    const full =
      this.#events.length >= this.#limits.size ||
      kilobytes(this.#events) >= largestBatch ||
      (this.#options.keepalive && kilobytes(this.#events) >= largestKeepalive);
    if ((full || this.#hidden) && !this.#busy) {
      this.#send(1);
    } else {
      this.#schedule(1);
    }
  };

  readonly flush = async () => {
    while (this.#events.length && !this.#busy && !this.#retry.pending) {
      // oxlint-disable-next-line no-await-in-loop -- One request holds one batch.
      await this.#send(1);
    }
  };

  #schedule(attempt: number, delay?: number) {
    if (this.#scheduled) {
      return;
    }
    this.#scheduled = true;
    later(this.#signal, this.#wait || delay || this.#limits.timeout, () => {
      this.#scheduled = false;
      this.#send(attempt);
    });
    this.#wait = 0;
  }

  async #post(events: Fields[], attempts: number) {
    const body = {
      batch: events.map(({ sentAt: _sentAt, ...event }) => event),
      sentAt: new Date().toISOString(),
      writeKey: events[0]?.writeKey,
    };
    const response = await post(this.#address, body, {
      attempts,
      ...(this.#hidden ? { keepalive: true } : undefined),
      options: this.#options,
      signal: this.#signal,
    });
    const error = responseError(response, this.#policy);
    // A batch that the service refuses for good is lost without a report.
    if (error && !(error instanceof NonRetryableError)) {
      throw error;
    }
  }

  async #send(attempt: number) {
    if (!this.#retry.pending) {
      this.#retry = {
        backoff: 0,
        pending: false,
        rateLimited: 0,
        rateLimits: 0,
      };
      this.#sent = 0;
    }
    this.#retry.pending = false;
    if (!this.#events.length) {
      return;
    }
    this.#busy = true;
    const { batch, remaining } = splitBatch(this.#events);
    this.#events = remaining;
    const attempts = this.#sent;
    this.#sent += 1;
    try {
      await this.#post(batch, attempts);
      this.#continue();
    } catch (error) {
      if (!this.#signal.aborted) {
        this.#recover(
          batch,
          attempt,
          error instanceof RateLimitError ? error : undefined
        );
      }
    }
    this.#busy = false;
  }

  #continue() {
    if (this.#events.length) {
      this.#schedule(1);
    }
  }

  /** Put a failed batch back in front, or give up when a limit is reached. */
  #recover(batch: Fields[], attempt: number, limited?: RateLimitError) {
    const state = this.#retry;
    let delay: number | undefined;
    if (limited) {
      state.rateLimits += 1;
      state.rateLimited += limited.delay;
      if (
        state.rateLimits > this.#policy.rateLimits ||
        state.rateLimited > this.#policy.totalRateLimit
      ) {
        this.#continue();
        return;
      }
      this.#wait = limited.delay;
    } else {
      delay = backoffDelay(attempt, this.#policy);
      state.backoff += delay;
      if (
        attempt > this.#limits.retries ||
        state.backoff > this.#policy.totalBackoff
      ) {
        this.#continue();
        return;
      }
    }
    this.#events = [
      ...batch.map((event) =>
        "_metadata" in event
          ? {
              ...event,
              _metadata: {
                ...fieldsOf(event._metadata),
                retryCount: attempt,
              },
            }
          : event
      ),
      ...this.#events,
    ];
    state.pending = true;
    this.#schedule(limited ? attempt : attempt + 1, delay);
  }

  /** Send everything while the page can still start requests. */
  #hide(hidden: boolean) {
    this.#hidden = hidden;
    if (!hidden) {
      return;
    }
    // The events stay in the batch in case the page comes back. The service
    // drops the second copy by its message identifier.
    for (const chunk of unloadChunks(this.#events)) {
      quietly(this.#post(chunk, 0), console.error);
    }
  }
}
