import { fieldsOf, isNumber } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import { post } from "./request.js";

type Settle = (request: Promise<Response>) => Promise<void>;
interface Entry {
  payload: Fields;
  settle: Settle;
}
const largestBatch = 450;
const largestExit = 64;

const encoder = new TextEncoder();
/** The size of a list as JSON, in kilobytes. */
const sizeOf = (entries: readonly Entry[]) =>
  encoder.encode(JSON.stringify(entries.map(({ payload }) => payload))).length /
  1024;

/** Browsers limit requests that outlive the page, so split what remains. */
const split = (entries: readonly Entry[]) => {
  const chunks: Entry[][] = [];
  for (const entry of entries) {
    const chunk = chunks.at(-1);
    if (chunk && sizeOf(chunk) < largestExit) {
      chunk.push(entry);
    } else {
      chunks.push([entry]);
    }
  }
  return chunks;
};

/** Collect events and send them together when there are enough or time is up. */
export class Batch {
  readonly #address: string;
  #cancel: (() => void) | undefined;
  #entries: Entry[] = [];
  /** Once the page was hidden, nothing waits any more. */
  #leaving = false;
  readonly #signal: AbortSignal;
  readonly #size: number;
  readonly #timeout: number;

  constructor(host: string, config: Fields, signal: AbortSignal) {
    const { size, timeout } = config;
    this.#address = `${host}/b`;
    this.#signal = signal;
    this.#size = isNumber(size) ? size : 10;
    this.#timeout = isNumber(timeout) ? timeout : 5000;
    let left = false;
    const leave = () => {
      if (!left) {
        left = true;
        this.#leave();
      }
    };
    window.addEventListener("pagehide", leave, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          leave();
        } else {
          left = false;
        }
      },
      { signal }
    );
  }

  /** Resolves once the event was sent, or at once when it has to wait. */
  async add(payload: Fields, settle: Settle) {
    this.#entries.push({ payload, settle });
    if (
      this.#leaving ||
      this.#entries.length >= this.#size ||
      sizeOf(this.#entries) >= largestBatch
    ) {
      await this.flush();
      return;
    }
    this.#cancel ??= later(this.#signal, this.#timeout, () => {
      this.#cancel = undefined;
      quietly(this.flush(), console.error);
    });
  }

  readonly flush = async () => {
    const entries = this.#entries;
    this.#entries = [];
    if (entries.length) {
      await this.#send(entries);
    }
  };

  async #send(entries: readonly Entry[]) {
    const batch = entries.map(({ payload }) => payload);
    const { writeKey } = batch[0] ?? {};
    const body = JSON.stringify({ batch, writeKey });
    const request = post(this.#address, body, this.#leaving, this.#signal);
    await Promise.all(entries.map(({ settle }) => settle(request)));
  }

  #leave() {
    this.#leaving = true;
    this.#cancel?.();
    this.#cancel = undefined;
    const entries = this.#entries;
    this.#entries = [];
    const sending = split(entries).map((chunk) => this.#send(chunk));
    quietly(Promise.all(sending), console.error);
  }
}

export const createBatch = (
  host: string,
  settings: Fields,
  signal: AbortSignal
) => {
  const { config, strategy } = fieldsOf(settings.deliveryStrategy);
  return strategy === "batching"
    ? new Batch(host, fieldsOf(config), signal)
    : undefined;
};
