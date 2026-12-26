import { objectOf, inspect } from "./detail.js";
import { serializeEnvelope } from "./envelope.js";
import type { Envelope } from "./envelope.js";
import { leadingInteger } from "./numbers.js";
import { originalOf } from "./patch.js";

export interface TransportResponse {
  statusCode?: number;
  headers?: Record<string, string | null>;
}
export interface TransportRequest {
  body: string | Uint8Array<ArrayBuffer>;
}
export interface Transport {
  send: (envelope: Envelope) => PromiseLike<TransportResponse>;
  flush: (timeout?: number) => PromiseLike<boolean>;
}
export interface TransportOptions {
  url: string;
  tunnel?: string | undefined;
  headers?: Record<string, string>;
  fetchOptions?: RequestInit;
  bufferSize?: number;
  recordDroppedEvent: (
    reason: string,
    category: string,
    count?: number
  ) => void;
}

/** Rate limits, client reports and the buffer count work in these categories. */
const categories = new Map(
  Object.entries({
    check_in: "monitor",
    client_report: "internal",
    event: "error",
    log: "log_item",
    profile_chunk: "profile",
    raw_security: "security",
    replay_event: "replay",
    replay_recording: "replay",
    sessions: "session",
    trace_metric: "metric",
    user_report: "default",
  })
);
const categoryOf = (type: string) => categories.get(type) ?? type;

/** When each category may be sent again. The category `all` covers every other. */
export type RateLimits = Record<string, number>;
const minute = 60_000;

const retryDelay = (header: string, now: number) => {
  const wait = leadingInteger(header);
  if (!Number.isNaN(wait)) {
    return wait * 1000;
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? minute : date - now;
};

/** Apply the limits that a response asks for. */
export const updateRateLimits = (
  limits: RateLimits,
  response: TransportResponse,
  now = Date.now()
) => {
  const updated = { ...limits };
  const header = response.headers?.["x-sentry-rate-limits"];
  const retryAfter = response.headers?.["retry-after"];
  if (!header) {
    if (retryAfter) {
      updated.all = now + retryDelay(retryAfter, now);
    } else if (response.statusCode === 429) {
      updated.all = now + minute;
    }
    return updated;
  }
  for (const limit of header.trim().split(",")) {
    const { 0: wait = "", 1: listed = "", 4: namespaces } = limit.split(":");
    const parsed = leadingInteger(wait);
    const until = now + (Number.isNaN(parsed) ? minute : parsed * 1000);
    for (const category of listed ? listed.split(";") : ["all"]) {
      const custom = !namespaces || namespaces.split(";").includes("custom");
      if (category !== "metric_bucket" || custom) {
        Object.assign(updated, { [category]: until });
      }
    }
  }
  return updated;
};

/** Work in progress, up to a limit. */
export class TaskBuffer {
  readonly #limit: number;
  #lastId = 0;
  readonly #tasks = new Map<number, Promise<void>>();
  constructor(limit: number) {
    this.#limit = limit;
  }
  get full() {
    return this.#tasks.size >= this.#limit;
  }
  add<Result>(task: PromiseLike<Result>) {
    this.#lastId += 1;
    this.#tasks.set(this.#lastId, this.#track(task, this.#lastId));
  }
  async #track<Result>(task: PromiseLike<Result>, id: number) {
    try {
      await task;
    } catch {
      // Whoever started the task handles its failure.
    } finally {
      this.#tasks.delete(id);
    }
  }
  /** True when everything finished before the timeout. Zero waits forever. */
  async drain(timeout = 0) {
    if (this.#tasks.size === 0) {
      return true;
    }
    const finish = async () => {
      await Promise.allSettled(this.#tasks.values());
      return true;
    };
    if (!timeout) {
      return finish();
    }
    const { promise: late, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(resolve, timeout, false);
    const result = await Promise.race([finish(), late]);
    clearTimeout(timer);
    return result;
  }
}

/** Send envelopes with rate limiting. Losses go to the client report. */
export const createTransport = (
  options: Pick<TransportOptions, "bufferSize" | "recordDroppedEvent">,
  request: (request: TransportRequest) => PromiseLike<TransportResponse>
): Transport => {
  const buffer = new TaskBuffer(options.bufferSize || 64);
  let limits: RateLimits = {};
  const allowed = ([headers, items]: Envelope): Envelope => [
    headers,
    items.filter(([{ type }]) => {
      const category = categoryOf(type);
      const limited = (limits[category] || limits.all || 0) > Date.now();
      if (limited) {
        options.recordDroppedEvent("ratelimit_backoff", category);
      }
      return !limited;
    }),
  ];
  const lose = (reason: string, items: Envelope[1]) => {
    if (!items.some(([{ type }]) => type === "client_report")) {
      for (const [{ type }] of items) {
        options.recordDroppedEvent(reason, categoryOf(type));
      }
    }
  };
  const deliver = async (
    body: TransportRequest["body"],
    items: Envelope[1]
  ) => {
    let response: TransportResponse;
    try {
      response = await request({ body });
    } catch (error) {
      lose("network_error", items);
      throw error;
    }
    if (response.statusCode === 413) {
      lose("send_error", items);
    } else {
      limits = updateRateLimits(limits, response);
    }
    return response;
  };
  return {
    flush: (timeout) => buffer.drain(timeout),
    async send(envelope) {
      const kept = allowed(envelope);
      const [, items] = kept;
      if (items.length === 0) {
        return {};
      }
      if (buffer.full) {
        lose("queue_overflow", items);
        return {};
      }
      const task = deliver(serializeEnvelope(kept), items);
      buffer.add(task);
      return await task;
    },
  };
};

const keepaliveBytes = 60_000;
const keepaliveRequests = 15;
/** The browser has one limit for the whole page, so all clients count together. */
let pendingBytes = 0;
let pendingRequests = 0;
/** A request counts until its reply is complete, which can be later than its headers. */
const finishReply = async (reply: PromiseLike<Response>, bytes: number) => {
  try {
    const { body } = await reply;
    // Drop each part as it arrives, because a tunnel can answer with anything.
    await body?.pipeTo(new WritableStream());
  } catch {
    // A failed request holds nothing either.
  } finally {
    pendingBytes -= bytes;
    pendingRequests -= 1;
  }
};

/** The SDK must not report its own requests. */
const unpatchedFetch = (): typeof fetch => {
  const original: typeof fetch = objectOf(originalOf(inspect(fetch)) ?? fetch);
  return original.bind(globalThis);
};

/** Deliver with fetch. Small requests survive the page closing. */
export const makeFetchTransport = (
  options: TransportOptions,
  nativeFetch: typeof fetch = unpatchedFetch()
): Transport =>
  createTransport(
    { ...options, bufferSize: options.bufferSize || 40 },
    async ({ body }) => {
      pendingBytes += body.length;
      pendingRequests += 1;
      const init: RequestInit = {
        body,
        keepalive:
          pendingBytes <= keepaliveBytes && pendingRequests < keepaliveRequests,
        method: "POST",
        referrerPolicy: "strict-origin",
      };
      if (options.headers) {
        init.headers = options.headers;
      }
      // Another script's fetch can throw at once. This makes that a failed request too.
      const request = async () =>
        await nativeFetch(options.url, { ...init, ...options.fetchOptions });
      const reply = request();
      void finishReply(reply, body.length);
      const { headers, status } = await reply;
      return {
        headers: {
          "retry-after": headers.get("Retry-After"),
          "x-sentry-rate-limits": headers.get("X-Sentry-Rate-Limits"),
        },
        statusCode: status,
      };
    }
  );
