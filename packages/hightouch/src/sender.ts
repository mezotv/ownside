import type { Fields } from "@ownside/analytics-js/values";

/** Browsers refuse keepalive requests that hold more than this together. */
export const keepaliveLimit = 65_536;

const encoder = new TextEncoder();
export const byteLength = (text: string) => encoder.encode(text).length;

/** Posts JSON. Requests that outlive the page share one budget. */
export class Sender {
  readonly #pending = new Set<Promise<Response>>();
  readonly #signal: AbortSignal;
  #used = 0;

  constructor(signal: AbortSignal) {
    this.#signal = signal;
  }

  async post(address: string, body: string, keepalive = false) {
    const size = keepalive ? byteLength(body) : 0;
    const outlives = keepalive && size <= keepaliveLimit;
    if (!outlives) {
      return await this.#fetch(address, body, false);
    }
    while (this.#used + size > keepaliveLimit) {
      // oxlint-disable-next-line no-await-in-loop -- Room appears when a request ends.
      await Promise.race(
        [...this.#pending].map((request) => Promise.allSettled([request]))
      );
    }
    this.#used += size;
    const request = this.#fetch(address, body, true);
    this.#pending.add(request);
    try {
      return await request;
    } finally {
      this.#used -= size;
      this.#pending.delete(request);
    }
  }

  async #fetch(address: string, body: string, keepalive: boolean) {
    return await fetch(address, {
      body,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      keepalive,
      method: "POST",
      signal: this.#signal,
    });
  }
}

/** Settings of one request that the account or the page can change. */
export interface DeliveryConfig extends Fields {
  /** Let requests outlive the page. Only for single events. */
  keepalive?: boolean;
  /** Events in one batch. */
  size?: number;
  /** Milliseconds before an incomplete batch is sent. */
  timeout?: number;
}
