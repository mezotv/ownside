import { later } from "@ownside/core/client";

import { isRecent, EnvelopeBuffer } from "./buffer.js";
import type { Engine } from "./engine.js";
import { envelope, Endpoint } from "./envelopes.js";
import type { Envelope } from "./envelopes.js";
import type { Message } from "./messages.js";
import { OutgoingBuffer } from "./outgoing-buffer.js";
import { encode, encodeBatch, schemas } from "./protocol.js";
import { defaultServer } from "./settings.js";

const interval = 3000;
const batchSize = 10;
const firstDelay = 2000;
const longestDelay = 5000;
const retries = 3;
const slow = 5000;
const kinds = ["Track", "Identify", "AUP"];

interface Parcel {
  body: Uint8Array<ArrayBuffer>;
  envelopes: readonly Envelope[];
  path: string;
}
const chunk = (entries: readonly Envelope[]) =>
  Array.from({ length: Math.ceil(entries.length / batchSize) }, (_, index) =>
    entries.slice(index * batchSize, (index + 1) * batchSize)
  );
/** Group messages into requests: user properties, then events, then identities. */
const parcels = (envelopes: readonly Envelope[]): Parcel[] => {
  const ofType = (type: number) =>
    envelopes.filter((entry) => entry.type === type);
  return [
    ...ofType(Endpoint.User).map((entry) => ({
      body: Uint8Array.from(encode(schemas.user, entry.payload)),
      envelopes: [entry],
      path: "add_user_properties",
    })),
    ...chunk(ofType(Endpoint.Track)).map((entries) => ({
      body: encodeBatch(entries.map(({ payload }) => payload)),
      envelopes: entries,
      path: "track",
    })),
    ...ofType(Endpoint.Identify).map((entry) => ({
      body: Uint8Array.from(encode(schemas.identity, entry.payload)),
      envelopes: [entry],
      path: "identify",
    })),
  ];
};
const isVisible = () => document.visibilityState === "visible";

/** Stores messages, sends them in batches and repeats failed requests. */
export class Network {
  readonly #engine: Engine;
  readonly #failed: EnvelopeBuffer;
  readonly #outgoing: OutgoingBuffer;
  readonly #server: string;
  #cancelTimer: (() => void) | undefined;
  #sending: Promise<void> | undefined;
  constructor(engine: Engine) {
    const { envId, logger, settings } = engine;
    const server = settings.ingestServer || defaultServer;
    this.#engine = engine;
    this.#server = /^https?:\/\//u.test(server) ? server : `https://${server}`;
    this.#outgoing = new OutgoingBuffer(`_hp5_network_buffer.${envId}`, logger);
    this.#failed = new EnvelopeBuffer(`_hp5_retry_buffer.${envId}`, logger);
    this.#retryStored();
    this.schedule();
  }
  add(messages: readonly Message[]) {
    if (this.#engine.isForgotten) {
      return;
    }
    const envelopes = messages
      .map((message) => envelope(message, this.#engine.envId))
      .filter((entry) => entry !== undefined);
    if (envelopes.length > 0) {
      this.#outgoing.add(envelopes);
    }
    const isUrgent = messages.some(({ type }) => type.startsWith("meta_"));
    if ((this.#outgoing.size >= batchSize && !this.#sending) || isUrgent) {
      void this.send();
    }
  }
  /** Send what is stored and schedule the next attempt. */
  async send() {
    if (this.#engine.isStopped) {
      return;
    }
    if (this.#sending || this.#outgoing.size === 0) {
      this.schedule();
      return;
    }
    this.#cancelTimer?.();
    this.#sending = this.#sendAll();
    await this.#sending;
    this.#sending = undefined;
    this.schedule();
  }
  /** Resolve after everything that is stored now was sent. */
  async flush() {
    await this.#sending;
    await this.send();
  }
  /** Send at once without waiting for replies. The messages stay for the next visit. */
  sendBeforeLeaving() {
    for (const parcel of parcels(this.#outgoing.peek(this.#outgoing.size))) {
      void this.#post(parcel, true);
    }
  }
  schedule() {
    this.#cancelTimer?.();
    if (isVisible() && !this.#engine.isStopped) {
      this.#cancelTimer = later(this.#engine.stopSignal, interval, () => {
        void this.send();
      });
    }
  }
  clear() {
    this.#outgoing.remove();
    this.#failed.remove();
  }

  async #sendAll() {
    const count = this.#outgoing.size;
    const envelopes = this.#outgoing.peek(count);
    this.#measure(envelopes);
    await Promise.all(
      parcels(envelopes).map((parcel) => this.#deliver(parcel, retries))
    );
    if (!this.#engine.isForgotten) {
      this.#outgoing.drop(count);
    }
  }
  async #retryStored() {
    const count = this.#failed.size;
    if (count > 0) {
      await Promise.all(
        parcels(this.#failed.peek(count)).map((parcel) =>
          this.#deliver(parcel, 0)
        )
      );
      if (!this.#engine.isForgotten) {
        this.#failed.drop(count);
      }
    }
  }
  #measure(envelopes: readonly Envelope[]) {
    const { telemetry } = this.#engine;
    for (const { timestamp, type } of envelopes) {
      const delay = Date.now() - timestamp;
      const detail = Object.fromEntries([
        ["messageType", kinds[type]],
        ["delay", delay],
      ]);
      telemetry.sample(10_000, "Message processing delay", detail);
      if (delay > slow) {
        telemetry.sample(100, "High message processing delay", detail);
      }
    }
  }
  /**
   * A server error waits for the next page. Other failures are repeated here,
   * until tracking stops.
   */
  async #deliver(parcel: Parcel, attempts: number, delay = firstDelay) {
    const status = await this.#post(parcel, false);
    if (
      status !== undefined &&
      status < 500 &&
      (status < 300 || status === 400)
    ) {
      return;
    }
    const { stopSignal } = this.#engine;
    const isLast =
      attempts === 0 ||
      stopSignal.aborted ||
      (status !== undefined && status >= 500);
    if (!isLast) {
      const { promise, resolve } = Promise.withResolvers<null>();
      const finish = () => resolve(null);
      stopSignal.addEventListener("abort", finish, { once: true });
      later(stopSignal, delay, () => {
        stopSignal.removeEventListener("abort", finish);
        finish();
      });
      await promise;
      if (!stopSignal.aborted) {
        await this.#deliver(
          parcel,
          attempts - 1,
          Math.min(delay ** 2, longestDelay)
        );
        return;
      }
    }
    if (!this.#engine.isForgotten) {
      this.#failed.add(parcel.envelopes.filter(isRecent));
    }
  }
  async #post({ body, path }: Parcel, keepalive: boolean) {
    let result: number | undefined;
    try {
      const { status } = await fetch(`${this.#server}/api/capture/v2/${path}`, {
        body,
        headers: { "Content-Type": "application/octet-stream" },
        method: "POST",
        ...(keepalive && { keepalive }),
      });
      result = status;
    } catch {
      // A failed connection is repeated later.
    }
    return result;
  }
}
