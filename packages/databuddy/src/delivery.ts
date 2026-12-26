import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readRefusal } from "./requests.js";
import type { Reply, Requests } from "./requests.js";

export type EventKind =
  | "engagement"
  | "error"
  | "event"
  | "network"
  | "page"
  | "web_vital";

interface Channel {
  active: Fields[] | undefined;
  cancelTimer: (() => void) | undefined;
  dropped: number;
  endpoint: string;
  /** The largest number of events in one request. */
  limit: number;
  parameter: "client_id" | "website_id";
  retries: number;
  /** Send as soon as this many events wait. */
  threshold: number;
  waiting: Fields[];
}
export interface DeliveryOptions {
  apiUrl: string;
  batchSize: number;
  batchTimeout: number;
  blocked: () => boolean;
  clientId: string;
  initialRetryDelay: number;
  requests: Requests;
  retry: boolean;
  /** Unload requests are not available to the tracking pixel. */
  unloads: boolean;
  warn: (message: string) => void;
}

const longestQueue = 1000;
const unloadLimit = 60 * 1024;
const keepaliveLimit = 64 * 1024;
const temporaryRefusal = 15 * 60 * 1000;
const day = 24 * 60 * 60 * 1000;

const readError = (reply: Value, name: string) => {
  const fields = fieldsOf(reply);
  return textOf(fields[name]) ?? textOf(fieldsOf(fields.error)[name]) ?? "";
};
export const readErrorCode = (reply: Value) =>
  readError(reply, "code").split(".").at(-1) ?? "";
export const readErrorText = (reply: Value) => {
  const message =
    readError(reply, "message") || "Databuddy didn't accept these events";
  const fix = readError(reply, "fix");
  return `${message.replace(/\.$/u, "")}.${fix ? ` ${fix}` : ""}`;
};

/** Databuddy can ask a browser to stop for a while. The note survives reloads. */
export const readPause = (key: string, sessionId?: string) => {
  const stored = readStorage("localStorage", key);
  if (stored === null) {
    return false;
  }
  const note = parseFields(stored);
  const remaining = Number(note?.endsAt) - Date.now();
  const applies = note?.sessionId === undefined || note.sessionId === sessionId;
  if (remaining > 0 && remaining <= day && applies) {
    return true;
  }
  writeStorage("localStorage", key, null);
  return false;
};

const serialize = (events: Fields[]) => JSON.stringify(events);
const channel = (
  endpoint: string,
  limit: number,
  threshold: number,
  parameter: Channel["parameter"] = "client_id"
): Channel => ({
  active: undefined,
  cancelTimer: undefined,
  dropped: 0,
  endpoint,
  limit,
  parameter,
  retries: 0,
  threshold,
  waiting: [],
});

const sendWithoutAnswer = (address: string, body: Blob) => {
  try {
    return navigator.sendBeacon?.(address, body) ?? false;
  } catch {
    return false;
  }
};

/** Queue events by kind, send them in batches and hand them to the browser on unload. */
export const createDelivery = (
  signal: AbortSignal,
  options: DeliveryOptions
) => {
  const { blocked, clientId, requests, warn } = options;
  const channels: Record<EventKind, Channel> = {
    engagement: channel("/engagement", 20, 1),
    error: channel("/errors", 50, 10),
    event: channel("/track", 100, 10, "website_id"),
    network: channel("/network", 100, 50),
    page: channel("/batch", 100, options.batchSize),
    web_vital: channel("/vitals", 20, 6),
  };
  const kinds = [
    "page",
    "event",
    "web_vital",
    "network",
    "error",
    "engagement",
  ] as const;
  const pauseKey = `databuddy_refused:${clientId}`;
  const reported = new Set<string>();
  let keepaliveBytes = 0;
  let refused = false;
  let round = 0;
  /** Counts refusals. Events from before the last one never come back. */
  let cancellations = 0;

  const warnOnce = (key: string, message: string) => {
    if (!reported.has(key)) {
      reported.add(key);
      warn(message);
    }
  };
  const isBlocked = () => blocked() || refused || readPause(pauseKey);
  const noteAnswer = (endpoint: string, data: Value) => {
    const rejected = listOf(fieldsOf(data).rejected);
    if (rejected.length) {
      const reason = textOf(fieldsOf(rejected[0]).error) ?? "Invalid event";
      warnOnce(
        reason,
        `Databuddy didn't accept ${rejected.length} event(s) sent to ${endpoint}: ${reason}. The rest were recorded.`
      );
    }
  };
  const noteRefusal = (data: Value) => {
    const code = readErrorCode(data);
    if (code === "BILLING_LIMIT_EXCEEDED") {
      const note = { endsAt: Date.now() + temporaryRefusal };
      writeStorage("localStorage", pauseKey, JSON.stringify(note));
    } else if (
      [
        "INGEST_INVALID_CLIENT_ID",
        "INGEST_ORIGIN_NOT_AUTHORIZED",
        "TRACK_WEBSITE_NOT_FOUND",
      ].includes(code)
    ) {
      refused = true;
      warnOnce(
        code,
        `Nothing from this page is recorded: ${readErrorText(data)}`
      );
    } else if (code === "INVALID_EVENT_SCHEMA") {
      const { field, message } = fieldsOf(listOf(fieldsOf(data).errors)[0]);
      const reason =
        textOf(field) !== undefined && textOf(message)
          ? `${textOf(field) || "event"}: ${textOf(message)}`
          : readErrorText(data);
      warnOnce(
        reason,
        `Databuddy didn't accept these events, so they weren't recorded. ${reason}`
      );
    }
  };

  const clearTimer = (target: Channel) => {
    target.cancelTimer?.();
    target.cancelTimer = undefined;
  };
  const retryDelay = (retries: number) => {
    const first = Math.max(250, Math.min(options.initialRetryDelay, 30_000));
    const delay = Math.min(first * 2 ** Math.min(retries - 1, 16), 30_000);
    return delay * (0.5 + Math.random() / 2);
  };

  const sendParts = (target: Channel, events: Fields[], turn: number) => {
    const parts = [events];
    let delivered: Reply | undefined;
    const next = async (): Promise<{ reply: Reply; unsent: Fields[] }> => {
      const part = parts.shift() ?? [];
      const reply = await requests.post(
        target.endpoint,
        part,
        { [target.parameter]: clientId },
        { body: serialize(part) }
      );
      const isTooLarge = !reply.ok && reply.status === 413 && turn === round;
      if (isTooLarge && part.length > 1) {
        const middle = Math.ceil(part.length / 2);
        parts.unshift(part.slice(0, middle), part.slice(middle));
        return next();
      }
      if (reply.ok) {
        delivered = reply;
        noteAnswer(target.endpoint, reply.data);
      } else if (isTooLarge) {
        warn(
          `Databuddy refused an event sent to ${target.endpoint} as too large, so it was dropped. Send fewer or smaller properties.`
        );
      } else {
        noteRefusal(reply.data);
        return { reply, unsent: [part, ...parts].flat() };
      }
      if (turn === round) {
        target.active = parts.flat();
      }
      return parts.length ? next() : { reply: delivered ?? reply, unsent: [] };
    };
    return next();
  };
  const flush = async (target: Channel): Promise<void> => {
    if (isBlocked()) {
      clearTimer(target);
      target.waiting = [];
      target.retries = 0;
      return;
    }
    if (target.active) {
      return;
    }
    clearTimer(target);
    if (!target.waiting.length) {
      target.retries = 0;
      return;
    }
    const events = target.waiting.splice(0, target.limit);
    const turn = round;
    target.active = events;
    const { reply, unsent } = await sendParts(target, events, turn);
    if (turn !== round) {
      return;
    }
    target.active = undefined;
    const isUsable = !isBlocked();
    if (!reply.ok && reply.retryable && options.retry && isUsable) {
      target.waiting.unshift(...unsent);
      target.retries += 1;
      const delay = Math.max(retryDelay(target.retries), reply.retryAfter ?? 0);
      // oxlint-disable-next-line no-use-before-define
      schedule(target, delay, true);
      return;
    }
    target.retries = 0;
    if (reply.ok && target.dropped) {
      warn(
        `${target.dropped} events for ${target.endpoint} were dropped while Databuddy couldn't be reached.`
      );
      target.dropped = 0;
    }
    if (target.waiting.length && isUsable) {
      // oxlint-disable-next-line no-use-before-define
      schedule(target, 0, true);
    }
  };
  const schedule = (target: Channel, delay: number, replace = false) => {
    if (replace) {
      clearTimer(target);
    }
    target.cancelTimer ??= later(signal, delay, () => {
      target.cancelTimer = undefined;
      flush(target);
    });
  };

  /** Take back events that wait for an answer, so that they can be sent another way. */
  const reclaim = () => {
    const reclaimed = kinds.filter((kind) => channels[kind].active?.length);
    for (const kind of reclaimed) {
      const target = channels[kind];
      target.waiting.unshift(...(target.active ?? []));
      target.active = undefined;
    }
    if (reclaimed.length) {
      round += 1;
      requests.cancel();
    }
    return reclaimed;
  };

  const restore = (target: Channel, events: Fields[], retryAfter?: number) => {
    if (signal.aborted) {
      return;
    }
    target.waiting.unshift(...events);
    const isWaiting = target.retries > 0 && target.cancelTimer;
    if (isWaiting) {
      return;
    }
    if (retryAfter === undefined) {
      flush(target);
    } else {
      target.retries += 1;
      schedule(target, Math.max(retryDelay(target.retries), retryAfter), true);
    }
  };
  /** Send events in a request that outlives the page. */
  const sendOnUnload = (target: Channel, events: Fields[]) => {
    if (!options.unloads || isBlocked()) {
      return false;
    }
    const address = `${options.apiUrl}${target.endpoint}?client_id=${encodeURIComponent(clientId)}`;
    const body = new Blob([serialize(events)], {
      type: "text/plain;charset=UTF-8",
    });
    const { size } = body;
    if (keepaliveBytes + size > keepaliveLimit) {
      return sendWithoutAnswer(address, body);
    }
    keepaliveBytes += size;
    const settled = new AbortController();
    let isLeaving = false;
    window.addEventListener(
      "pagehide",
      ({ persisted }) => {
        isLeaving = !persisted;
      },
      { signal: settled.signal }
    );
    const before = cancellations;
    const send = async () => {
      let response: Response | undefined;
      try {
        response = await fetch(address, {
          body,
          credentials: "omit",
          keepalive: true,
          method: "POST",
        });
      } catch {
        // Recover below.
      }
      keepaliveBytes -= size;
      settled.abort();
      if (before !== cancellations) {
        return;
      }
      if (response) {
        const { retryAfter = 0, retryable } = readRefusal(response);
        if (!response.ok && retryable) {
          restore(target, events, retryAfter);
        }
        return;
      }
      setTimeout(() => {
        if (before !== cancellations) {
          return;
        }
        const isSent =
          isLeaving ||
          (document.visibilityState === "hidden" &&
            !isBlocked() &&
            sendWithoutAnswer(address, body));
        if (!isSent) {
          restore(target, events);
        }
      }, 0);
    };
    send();
    return true;
  };
  const unload = (target: Channel) => {
    while (target.waiting.length) {
      const events: Fields[] = [];
      let size = 2;
      for (const event of target.waiting.slice(0, target.limit)) {
        const added = new Blob([JSON.stringify(event)]).size + 1;
        if (events.length && size + added > unloadLimit) {
          break;
        }
        events.push(event);
        size += added;
      }
      if (!sendOnUnload(target, events)) {
        flush(target);
        return;
      }
      target.waiting.splice(0, events.length);
    }
  };

  return {
    /** Drop every event and request. */
    cancel() {
      cancellations += 1;
      round += 1;
      requests.cancel();
      for (const kind of kinds) {
        const target = channels[kind];
        clearTimer(target);
        target.active = undefined;
        target.retries = 0;
        target.waiting = [];
      }
    },
    enqueue(kind: EventKind, event: Fields) {
      const target = channels[kind];
      if (target.waiting.length >= longestQueue) {
        if (!target.dropped) {
          warn(
            `Databuddy can't be reached, so events after the first ${longestQueue} waiting for ${target.endpoint} are dropped until it can.`
          );
        }
        target.dropped += 1;
        return;
      }
      target.waiting.push(event);
      schedule(target, options.batchTimeout);
      if (target.waiting.length >= target.threshold && !target.retries) {
        flush(target);
      }
    },
    async flush(selected: readonly EventKind[] = kinds) {
      await Promise.all(selected.map((kind) => flush(channels[kind])));
    },
    isBlocked,
    /** Send one event at once. */
    async sendDirect(endpoint: string, event: Fields) {
      if (isBlocked()) {
        return;
      }
      const reply = await requests.post(
        endpoint,
        event,
        { client_id: clientId },
        { keepalive: true }
      );
      if (reply.ok) {
        noteAnswer(endpoint, reply.data);
      } else {
        noteRefusal(reply.data);
      }
    },
    /** Send one event while the page closes. */
    sendLast(kind: EventKind, event: Fields) {
      sendOnUnload(channels[kind], [event]);
    },
    /** Send what waits while the page closes, or only hides. */
    unload(isClosing: boolean) {
      if (isClosing) {
        reclaim();
      }
      for (const kind of kinds) {
        const target = channels[kind];
        if (isClosing || !target.retries) {
          unload(target);
        }
      }
    },
    /** Edit or drop events that have not been delivered. */
    update(edit: (kind: EventKind, event: Fields) => Fields | undefined) {
      const reclaimed = reclaim();
      for (const kind of kinds) {
        const target = channels[kind];
        target.waiting = target.waiting.flatMap((event) => {
          const edited = edit(kind, event);
          return edited ? [edited] : [];
        });
        if (reclaimed.includes(kind) && target.waiting.length) {
          target.retries += 1;
          schedule(target, retryDelay(target.retries));
        }
      }
    },
  };
};
export type Delivery = ReturnType<typeof createDelivery>;
