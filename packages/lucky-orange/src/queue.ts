import { quietly } from "@ownside/core/async";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createBatch } from "./batch.js";
import type { Batch } from "./batch.js";
import type { Bus } from "./bus.js";
import { compress } from "./compress.js";
import type { LuckyOrangeHosts } from "./hosts.js";
import { createPublisher } from "./pubsub.js";
import type { Settings } from "./settings.js";
import type { Sent, Socket } from "./socket.js";
import { shorten } from "./wire.js";

export type Topic = "events" | "recording-data" | "visitors";
export interface QueueItem {
  payload: Fields;
  topic: string;
}
export interface PushOptions {
  /** The member of the payload to compress. Without it the whole payload is. */
  compressPath?: string;
  immediately?: boolean;
}
export interface QueueOptions {
  bus: Bus;
  hosts: LuckyOrangeHosts;
  /** Runs after a topic reached the server. */
  onFlushed: (topic: Topic) => void;
  settings: Settings;
  signal: AbortSignal;
  socket: Socket;
}

const mostItems = 500;
const interval = 3000;
const immediateTopics = new Set<string>(["events", "visitors"]);
const shrink = (value: Value) => {
  const { c: encoding, d: data } = compress(JSON.stringify(value));
  return { c: encoding, d: data };
};
const wrap = (items: Fields[]) => items.map((data) => ({ data }));

/** One queue for each topic. Every topic waits for the reply before it sends again. */
export const createQueue = ({
  bus,
  hosts,
  onFlushed,
  settings,
  signal,
  socket,
}: QueueOptions) => {
  const queues = new Map<Topic, Batch<QueueItem>>();
  const sent = new WeakMap<QueueItem, Sent>();
  const publisher = createPublisher(signal, hosts);
  const siteId = settings.getSiteId();

  const sendBySocket = async (topic: Topic, items: QueueItem[]) => {
    const payloads = wrap(items.map(({ payload }) => shorten(payload)));
    const { status } = await socket.send(
      "message",
      { payloads, siteId, topic },
      (delivery) => {
        for (const item of items) {
          sent.set(item, delivery);
        }
      }
    );
    const code = Number(status);
    if (!(code >= 200 && code <= 299)) {
      throw new Error(`The server replied with status ${code}`);
    }
  };
  const deliver = async (topic: Topic, items: QueueItem[]) => {
    try {
      await sendBySocket(topic, items);
    } catch {
      for (const item of items) {
        sent.delete(item);
      }
      signal.throwIfAborted();
      await publisher.publish(
        topic,
        items.map(({ payload }) => shorten(payload))
      );
    }
    if (!signal.aborted) {
      onFlushed(topic);
    }
  };
  const queueOf = (topic: Topic) => {
    const known = queues.get(topic);
    if (known) {
      return known;
    }
    const created = createBatch<QueueItem>({
      interval,
      mostItems,
      onFlush: (items) => deliver(topic, items),
      signal,
    });
    queues.set(topic, created);
    return created;
  };
  const compressed = (payload: Value, path: string | undefined): Value => {
    if (!payload || settings.has("site.tracking.disableCompression")) {
      return payload;
    }
    if (path === undefined) {
      return shrink(payload);
    }
    const record: Fields = { ...fieldsOf(payload) };
    record[path] = shrink(record[path]);
    return record;
  };

  return {
    /** Send with the browser what the socket may not have delivered. */
    beacon() {
      for (const [topic, queue] of queues) {
        const items = queue.queued.filter(
          (item) => !sent.get(item)?.isDelivered()
        );
        if (items.length > 0) {
          navigator.sendBeacon(
            `https://${hosts.ingestion}/ajax`,
            JSON.stringify({
              payloads: wrap(items.map(({ payload }) => payload)),
              siteId,
              topic,
            })
          );
        }
        queue.clear();
      }
    },
    async flush() {
      await quietly(
        Promise.all([...queues.values()].map((queue) => queue.settle()))
      );
    },
    push(
      topic: Topic,
      payload: Value,
      meta: Fields = {},
      { compressPath, immediately = false }: PushOptions = {}
    ) {
      if (signal.aborted) {
        return;
      }
      const item: QueueItem = {
        payload: {
          createdAt: settings.getCurrentServerTime(),
          endpointKey: textOf(settings.get("site.endpointKey")),
          // Only recordings are large enough to compress.
          payload:
            topic === "recording-data"
              ? compressed(payload, compressPath)
              : payload,
          siteId,
          ...meta,
        },
        topic,
      };
      const queue = queueOf(topic);
      queue.push(item);
      if (immediately || immediateTopics.has(topic)) {
        queue.flush();
      }
      bus.emit("Queue Pushed", item);
    },
  };
};
export type Queue = ReturnType<typeof createQueue>;
