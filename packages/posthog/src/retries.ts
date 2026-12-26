import { readStorage, writeStorage } from "@ownside/core/storage";

import type { Config, RequestReply, Transport } from "./options.js";
import { withoutQuery, withQuery } from "./queries.js";
import type { PageRequest } from "./requests.js";
import { isReload } from "./session.js";
import {
  isRecord,
  listOf,
  numberOf,
  parseJson,
  recordOf,
  stringify,
  textOf,
} from "./values.js";
import type { Properties } from "./values.js";

const longestDelay = 1_800_000;
const handoffLimit = 262_144;

interface Failed {
  request: PageRequest;
  retryAt: number;
  savedAt?: number | undefined;
}

interface Channel {
  config: () => Config;
  send: (request: PageRequest) => void;
  /** Whether replay data may stay in sessionStorage during a reload. */
  mayStore: () => boolean;
  /** Whether stored data has to stay until the visitor decides. */
  isHeld: () => boolean;
  /** The visitor and window that stored replay data must belong to. */
  identity: () => Properties | undefined;
}

const backoff = (attempts: number) => {
  const full = 3000 * 2 ** attempts;
  const capped = Math.min(longestDelay, full);
  return Math.ceil(capped + (Math.random() - 0.5) * (capped - full / 2));
};
const isFresh = (time: number | undefined) =>
  time !== undefined &&
  Date.now() - time >= 0 &&
  Date.now() - time <= longestDelay;
const isRetryable = ({ statusCode }: RequestReply) =>
  statusCode !== 200 && (statusCode < 400 || statusCode >= 500);

const owned = (event: Properties, owner: Properties) =>
  event.event === "$snapshot" &&
  ["distinct_id", "$session_id", "$window_id"].every(
    (name) => recordOf(event.properties)[name] === owner[name]
  );
const hasFullSnapshot = (event: Properties) =>
  listOf(recordOf(event.properties).$snapshot_data).some(
    (item) => recordOf(item).type === 2
  );

/** Send requests again after a network or server failure, with growing delays. */
export class RetryQueue {
  readonly #channel: Channel;
  #failed: Failed[] = [];
  #timer: ReturnType<typeof setInterval> | undefined;
  #online = navigator.onLine;
  #controller: AbortController | undefined;
  #adopted = false;
  #generation = 0;
  /** Counts refusals after which the client goes on without the visitor. */
  #refusals = 0;

  constructor(channel: Channel) {
    this.#channel = channel;
    if (!channel.mayStore() || !isFresh(numberOf(this.#stored().savedAt))) {
      this.forgetStored();
    }
    this.resume();
  }
  get length() {
    return this.#failed.length;
  }

  resume() {
    this.#online = navigator.onLine;
    if (this.#controller) {
      return;
    }
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    window.addEventListener(
      "online",
      () => {
        this.#online = true;
        this.#retry();
      },
      { signal }
    );
    window.addEventListener(
      "offline",
      () => {
        this.#online = false;
      },
      { signal }
    );
    window.addEventListener("pageswap", (event) => this.#handOver(event), {
      signal,
    });
  }

  send(request: PageRequest, transport?: Transport) {
    const { batchKey, attempts } = request;
    const replay = batchKey === "recordings";
    if (replay && !transport && !this.#adopted) {
      this.#adopted = true;
      this.#adopt(request);
    }
    const generation = this.#generation;
    const refusals = this.#refusals;
    this.#channel.send({
      ...request,
      callback: (reply, wait = 0) => {
        if (replay && generation !== this.#generation) {
          return;
        }
        const limit = reply.statusCode === 0 ? 3 : 10;
        if (
          isRetryable(reply) &&
          (attempts ?? 0) < limit &&
          refusals === this.#refusals
        ) {
          this.#add(request, wait);
        } else {
          request.callback?.(reply);
        }
      },
      ...(transport && { transport }),
      url:
        attempts === undefined
          ? request.url
          : withQuery(request.url, { retry_count: attempts }),
    });
  }

  #add(request: PageRequest, wait: number) {
    const attempts = request.attempts ?? 0;
    this.#failed.push({
      request: { ...request, attempts: attempts + 1 },
      retryAt: Date.now() + Math.max(backoff(attempts), wait),
    });
    this.#poll();
  }
  #poll() {
    this.#timer ??= setInterval(() => {
      if (this.#online) {
        this.#retry();
      }
      if (this.#failed.length === 0) {
        this.#stopPolling();
      }
    }, 3000);
  }
  #stopPolling() {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }
  #retry() {
    const now = Date.now();
    const due = this.#failed.filter(({ retryAt }) => now > retryAt);
    this.#failed = this.#failed.filter(({ retryAt }) => now <= retryAt);
    for (const { request } of due) {
      this.send(request);
    }
  }

  get #key() {
    const { persistence_name: name, token } = this.#channel.config();
    return `ph_replay_retry_${JSON.stringify([token, name || token])}`;
  }
  #stored() {
    return recordOf(parseJson(readStorage("sessionStorage", this.#key)));
  }
  forgetStored() {
    if (!this.#channel.isHeld()) {
      writeStorage("sessionStorage", this.#key, null);
    }
  }

  /** Keep a full snapshot over a reload, because later changes depend on it. */
  #handOver(event: Event) {
    const owner = this.#channel.identity();
    if (!isReload(event) || !this.#channel.mayStore() || !owner) {
      return;
    }
    const found = this.#failed.find(({ request, savedAt }) => {
      const { batchGroup, batchKey, data } = request;
      return (
        (savedAt === undefined || isFresh(savedAt)) &&
        batchKey === "recordings" &&
        batchGroup &&
        Array.isArray(data) &&
        data.every((item) => owned(item, owner)) &&
        data.some(hasFullSnapshot)
      );
    });
    if (!found) {
      return;
    }
    const { request, retryAt, savedAt = Date.now() } = found;
    const text = stringify({
      batchGroup: request.batchGroup,
      data: request.data,
      retriesPerformedSoFar: request.attempts,
      retryAt,
      savedAt,
      url: withoutQuery(request.url, "retry_count"),
    });
    if (text.length <= handoffLimit) {
      writeStorage("sessionStorage", this.#key, text);
    }
  }
  /** Take over data that the previous page could not send. */
  #adopt(request: PageRequest) {
    const saved = this.#stored();
    this.forgetStored();
    const first = Array.isArray(request.data) ? request.data[0] : undefined;
    const data = listOf(saved.data).filter(isRecord);
    const attempts = numberOf(saved.retriesPerformedSoFar) ?? 0;
    const retryAt = numberOf(saved.retryAt);
    const owner = recordOf(first?.properties);
    if (
      !this.#channel.mayStore() ||
      !isFresh(numberOf(saved.savedAt)) ||
      textOf(saved.batchGroup) !== request.batchGroup ||
      textOf(saved.url) !== request.url ||
      retryAt === undefined ||
      attempts < 1 ||
      attempts > 10 ||
      data.length === 0 ||
      !data.every((item) => owned(item, owner))
    ) {
      return;
    }
    this.#failed.push({
      request: { ...request, attempts, callback: undefined, data },
      retryAt,
      savedAt: numberOf(saved.savedAt),
    });
    this.#poll();
  }

  /** Drop recorded data after the visitor withdraws permission. */
  dropReplay() {
    this.#generation += 1;
    this.#failed = this.#failed.filter(
      ({ request }) => request.batchKey !== "recordings"
    );
    this.forgetStored();
  }
  /** Send nothing again that failed or fails for a visitor who refused. */
  dropVisitor() {
    this.#refusals += 1;
    this.#failed = [];
    this.#stopPolling();
  }
  clear() {
    this.#generation += 1;
    this.#failed = [];
    this.#stopPolling();
    this.forgetStored();
  }

  unload() {
    this.#stopPolling();
    this.#controller?.abort();
    this.#controller = undefined;
    const waiting = this.#failed;
    this.#failed = [];
    for (const { request } of waiting) {
      this.#channel.send({ ...request, transport: "sendBeacon" });
    }
  }
}
