import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isUsable, localArea } from "./areas.js";
import { Batcher } from "./batcher.js";
import type { BatchConfig } from "./batcher.js";
import type { Consent } from "./consent.js";
import { truncate } from "./encoding.js";
import type { Hooks } from "./hooks.js";
import type { Logger } from "./logger.js";
import type { Callback, Channel, Route } from "./options.js";
import { createTransport } from "./transport.js";
import type { RequestOptions, TransportConfig } from "./transport.js";

type Queue = "events" | "groups" | "people";
const queues: Record<Queue, { route: Route; suffix: string }> = {
  events: { route: "track", suffix: "_ev" },
  groups: { route: "groups", suffix: "_gr" },
  people: { route: "engage", suffix: "_pp" },
};
const queueNames: Queue[] = ["events", "people", "groups"];
const keyOf = (token: string, queue: Queue) =>
  `__mpq_${token}${queues[queue].suffix}`;
/** Delete the batches that wait in storage. */
export const forgetBatches = (token: string) => {
  for (const queue of queueNames) {
    localArea.remove(keyOf(token, queue));
  }
};

export interface DeliveryConfig extends BatchConfig, TransportConfig {
  batch_requests: boolean;
  token: string;
}
export interface DeliveryHost {
  readonly config: DeliveryConfig;
  readonly consent: Consent;
  readonly hooks: Hooks;
  readonly logger: Logger;
  readonly signal: AbortSignal;
  endpoint: (channel: Channel, route: Route) => string;
  report: (error: Error | string, cause?: Error) => void;
}
export interface SendOptions extends RequestOptions {
  /** Send without waiting for a batch. */
  immediate?: boolean;
  skipHooks?: boolean;
}

/** Send events and updates, in batches when the page allows that. */
export class Delivery {
  readonly transport;
  readonly #batchers = new Map<Queue, Batcher>();
  readonly #host: DeliveryHost;
  #batching = false;
  #started = false;

  constructor(host: DeliveryHost) {
    this.#host = host;
    const { config, consent, report } = host;
    this.transport = createTransport({
      config,
      mayExempt: () => consent.isExempt,
      maySend: () => consent.canTrack,
      report,
    });
  }

  get isBatching() {
    return this.#batching;
  }
  #key(queue: Queue) {
    return keyOf(this.#host.config.token, queue);
  }
  #endpoint(queue: Queue) {
    return this.#host.endpoint(queue, queues[queue].route);
  }
  #prepare(queue: Queue, payload: Fields) {
    const [prepared] =
      this.#host.hooks.run(`before_send_${queue}`, payload) ?? [];
    return isFields(prepared) ? prepared : null;
  }

  /** Create the batches, or turn them off when the browser cannot store them. */
  open() {
    const { config, consent, logger, report, signal } = this.#host;
    if (signal.aborted) {
      return;
    }
    this.#batching = config.batch_requests;
    if (!config.batch_requests) {
      return;
    }
    if (!isUsable("localStorage")) {
      this.#batching = false;
      logger.log("Turning off batches. They need localStorage.");
      this.forget();
      return;
    }
    if (this.#batchers.size === 0) {
      for (const queue of queueNames) {
        const batcher = new Batcher(this.#key(queue), {
          config,
          disable: () => this.stop(),
          logger,
          mayStore: () => consent.canPersist,
          prepare: (payload) => this.#prepare(queue, payload),
          report,
          send: (batch, options, done) => {
            const data = this.transport.encode(batch);
            this.transport.send(this.#endpoint(queue), data, options, done);
          },
          signal,
        });
        this.#batchers.set(queue, batcher);
      }
      this.#watchUnload();
    }
    if (config.batch_autostart || this.#started) {
      this.start();
    }
  }
  #watchUnload() {
    const { signal } = this.#host;
    const flush = () => {
      const events = this.#batchers.get("events");
      if (events && !events.stopped) {
        events.flushOnUnload();
      }
    };
    window.addEventListener(
      "pagehide",
      ({ persisted }) => {
        if (persisted) {
          flush();
        }
      },
      { signal }
    );
    window.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          flush();
        }
      },
      { signal }
    );
  }

  start() {
    if (this.#host.signal.aborted) {
      return;
    }
    this.#started = true;
    if (this.#batchers.size > 0) {
      this.#batching = true;
      for (const batcher of this.#batchers.values()) {
        batcher.start();
      }
    }
  }
  /** Start again after a pause, if batches ran before it. */
  restart() {
    if (this.#started) {
      this.start();
    }
  }
  /** Stop the batches and delete what waits in them. */
  stop() {
    if (this.#host.signal.aborted) {
      return;
    }
    this.#batching = false;
    for (const batcher of this.#batchers.values()) {
      batcher.stop();
      batcher.clear();
    }
  }
  resetSizes() {
    for (const batcher of this.#batchers.values()) {
      batcher.resetSize();
    }
  }
  /** Delete the stored batches. */
  forget() {
    forgetBatches(this.#host.config.token);
  }

  /** Send every waiting item, then wait for the replies. */
  async flush() {
    if (this.#batching && !this.#host.signal.aborted) {
      const batches = [...this.#batchers.values()];
      await Promise.all(batches.map((batcher) => batcher.drain()));
    }
    await this.transport.settled();
  }

  /** Returns the payload, or false when nothing will be sent. */
  send(
    queue: Queue,
    update: Fields,
    { immediate, skipHooks, ...options }: SendOptions = {},
    done?: Callback
  ): Fields | false {
    if (this.#host.signal.aborted) {
      done?.(0);
      return false;
    }
    const payload = truncate(update, 255);
    const deliver = () => {
      const prepared = skipHooks ? payload : this.#prepare(queue, payload);
      return (
        prepared !== null &&
        this.transport.send(
          this.#endpoint(queue),
          this.transport.encode(prepared),
          options,
          (result) => done?.(result, prepared)
        ) &&
        prepared
      );
    };
    const batcher = this.#batchers.get(queue);
    if (!this.#batching || immediate || !batcher) {
      return deliver();
    }
    if (batcher.enqueue(payload)) {
      queueMicrotask(() => done?.(1, payload));
    } else {
      deliver();
    }
    return payload;
  }
}
