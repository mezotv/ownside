import { pause } from "@ownside/core/async";
import { later, pendingWork } from "@ownside/core/client";
import { tryBeacon } from "@ownside/core/transport";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createBacklog } from "./backlog.js";
import type { Waiting } from "./backlog.js";
import { circuitBreaker } from "./breaker.js";

export const version = "1.23.1";
/** The same for every account. The API expects it in each body. */
const clientKey = "Rdr7xK9mPqL2vNwYsT4jHcBfG8aE5uZo";
const batchSize = 25;
const flushDelay = 5000;
const largestBeacon = 65_536;
const timeout = 30_000;
const retryDelay = 1000;
const mostAttempts = 3;

const serialize = (value: Fields) =>
  JSON.stringify(
    value,
    (_key, item: Value) => textOf(item)?.toWellFormed() ?? item
  );
const sizeOf = (text: string) => new Blob([text]).size;

interface TransportOptions {
  endpoint: string;
  failed: (error: Error, context: string) => void;
  /** Add final events. Runs before the page may close. */
  finish: () => void;
  /** Rules can arrive while an event waits, so each one is checked again before it leaves. */
  isAllowed: (event: Fields) => boolean;
  lost: (name: string, amount?: number) => void;
  siteId: string;
}

export const createTransport = (
  signal: AbortSignal,
  { endpoint, failed, finish, isAllowed, lost, siteId }: TransportOptions
) => {
  const address = `${endpoint.replace(/\/$/u, "")}/tracker/event`;
  const breaker = circuitBreaker();
  const backlog = createBacklog((amount) => lost("pq_dropped", amount));
  const { settled, track } = pendingWork();
  let queue: Fields[] = [];
  let cancelTimer: (() => void) | undefined;
  let isLeaving = false;
  let isFailing = false;

  const payload = (
    batch: Fields[],
    isBeacon: boolean,
    userAgent = navigator.userAgent
  ) =>
    serialize({
      _c: clientKey,
      ...(!isBeacon &&
        userAgent.includes("Chrome/125.0.0.0 Safari/537.3") && {
          _ua: btoa(userAgent),
        }),
      batch,
      metadata: {
        isBeacon,
        itemCount: batch.length,
        sentAt: new Date().toISOString(),
        userAgent,
        version,
        workspaceId: siteId,
      },
    });
  const post = async (body: string) => {
    const response = await fetch(address, {
      body,
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`);
    }
  };
  const postTwice = async (batch: Fields[]) => {
    const body = payload(batch, false);
    try {
      await post(body);
    } catch {
      await pause(signal, retryDelay * (0.75 + Math.random() / 2));
      await post(body);
    }
  };

  const keepAlive = async (body: string) => {
    try {
      await fetch(address, {
        body,
        credentials: "omit",
        keepalive: true,
        method: "POST",
      });
    } catch {
      // The page is closing, so nothing can be repeated.
    }
  };
  const deliverLast = async (batch: Fields[]) => {
    try {
      await postTwice(batch);
    } catch {
      lost("beacon_false");
    }
  };
  const beacon = (batch: Fields[]) => {
    const agent = navigator.userAgent;
    const body = [agent, `${agent.slice(0, 100)}...`, ""]
      .map((userAgent) => payload(batch, true, userAgent))
      .find((text) => sizeOf(text) <= largestBeacon);
    if (body) {
      if (!tryBeacon(address, body)) {
        track(keepAlive(body));
      }
    } else if (batch.length > 1) {
      const middle = Math.floor(batch.length / 2);
      beacon(batch.slice(0, middle));
      beacon(batch.slice(middle));
    } else {
      track(deliverLast(batch));
    }
  };

  const waitInBacklog = (events: Fields[]) => {
    for (const event of events) {
      backlog.add(event);
    }
  };
  const repeatLater = (waiting: Waiting[], isOpen: boolean) => {
    for (const { attempts, event } of waiting) {
      const next = isOpen ? attempts : attempts + 1;
      if (next < mostAttempts) {
        backlog.add(event, next);
      } else {
        lost("retry_dropped");
      }
    }
  };
  const outbox = {
    async deliver(batch: Fields[], waiting: Waiting[]) {
      if (!breaker.allows()) {
        // Yield first, as a failed request would.
        await Promise.resolve();
        outbox.keep(batch, waiting, true);
        return;
      }
      try {
        await postTwice(batch);
      } catch {
        if (!signal.aborted) {
          breaker.failed();
          outbox.keep(batch, waiting, false);
        }
        return;
      }
      breaker.worked();
      if (isFailing) {
        isFailing = false;
        queue = [...backlog.take().map(({ event }) => event), ...queue];
        outbox.schedule(flushDelay);
      }
    },
    flush() {
      cancelTimer?.();
      cancelTimer = undefined;
      const waiting = isFailing
        ? backlog.take(batchSize).filter(({ event }) => isAllowed(event))
        : [];
      const batch = isFailing
        ? waiting.map(({ event }) => event)
        : queue.filter(isAllowed);
      if (!isFailing) {
        queue = [];
      }
      if (batch.length === 0 || signal.aborted) {
        return;
      }
      if (isLeaving) {
        beacon(batch);
      } else {
        track(outbox.deliver(batch, waiting));
      }
    },
    keep(batch: Fields[], waiting: Waiting[], isOpen: boolean) {
      if (waiting.length > 0) {
        repeatLater(waiting, isOpen);
        outbox.schedule(2 * flushDelay);
        return;
      }
      if (isOpen) {
        if (!isFailing) {
          isFailing = true;
          lost("circuit_open");
          waitInBacklog(queue.splice(0));
        }
        waitInBacklog(batch);
      } else {
        queue = [...batch, ...queue];
      }
      outbox.schedule(flushDelay);
    },
    schedule(delay: number) {
      cancelTimer ??= later(signal, delay, () => {
        cancelTimer = undefined;
        outbox.flush();
      });
    },
  };

  const leave = () => {
    if (!isLeaving) {
      finish();
      isLeaving = true;
      outbox.flush();
    }
  };
  const stay = () => {
    isLeaving = false;
  };
  const capture = { capture: true, signal };
  window.addEventListener("beforeunload", leave, capture);
  window.addEventListener("pagehide", leave, capture);
  window.addEventListener("pageshow", stay, { signal });
  document.addEventListener(
    "visibilitychange",
    () => (document.visibilityState === "hidden" ? leave() : stay()),
    { signal }
  );
  return {
    add(event: Fields) {
      if (signal.aborted) {
        return;
      }
      const { properties, type } = event;
      try {
        JSON.stringify(event);
      } catch (error) {
        failed(
          error instanceof Error ? error : new Error(String(error)),
          `transport.unserializable.${textOf(type)}`
        );
        return;
      }
      if (isFailing && (type === "sdk_error" || type === "sdk_health")) {
        beacon([event]);
      }
      if (isLeaving) {
        beacon([event]);
        return;
      }
      const isEntry =
        type === "pageview" && fieldsOf(properties).stage === "enter";
      if (isFailing && !isEntry) {
        backlog.add(event);
        return;
      }
      queue.push(event);
      if (isEntry || queue.length >= batchSize) {
        outbox.flush();
      } else {
        outbox.schedule(flushDelay);
      }
    },
    flush: outbox.flush,
    settled,
  };
};
