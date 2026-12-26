import { fieldsOf, isNumber } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import { byteLength, keepaliveLimit } from "./sender.js";
import type { Sender } from "./sender.js";

type Settle = (request: Promise<Response>) => Promise<void>;
interface Entry {
  data: string;
  settle: Settle;
  size: number;
}
const largestBatch = 460_800;

/** Collect events and send them together when there are enough or time is up. */
export class Batch {
  readonly #address: string;
  #cancel: (() => void) | undefined;
  #entries: Entry[] = [];
  #hidden = false;
  readonly #sender: Sender;
  readonly #signal: AbortSignal;
  #size = 0;
  readonly #standard: { size: number; timeout: number };
  #writeKey: Fields = {};

  constructor(
    address: string,
    config: Fields,
    sender: Sender,
    signal: AbortSignal
  ) {
    const { size, timeout } = config;
    this.#address = `${address}/v1/batch`;
    this.#sender = sender;
    this.#signal = signal;
    this.#standard = {
      size: isNumber(size) ? size : 10,
      timeout: isNumber(timeout) ? timeout : 5000,
    };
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
    signal.addEventListener("abort", () => (this.#entries = []), {
      once: true,
    });
  }

  /** Resolves once the event was sent, or at once when it has to wait. */
  async add(event: Fields, settle: Settle) {
    const { sentAt: _sentAt, ...rest } = event;
    const data = JSON.stringify(rest);
    if (!this.#entries.length) {
      const { writeKey } = event;
      this.#writeKey = writeKey === undefined ? {} : { writeKey };
    }
    const size = byteLength(data);
    this.#entries.push({ data, settle, size });
    this.#size += size + 1;
    if (
      this.#hidden ||
      this.#entries.length >= this.#standard.size ||
      this.#size >= largestBatch
    ) {
      await this.flush();
      return;
    }
    this.#cancel ??= later(this.#signal, this.#standard.timeout, () => {
      quietly(this.flush(), console.error);
    });
  }

  readonly flush = async () => {
    this.#cancel?.();
    this.#cancel = undefined;
    const entries = this.#entries;
    if (!entries.length) {
      return;
    }
    this.#entries = [];
    this.#size = 0;
    const start = `${JSON.stringify(this.#writeKey).slice(0, -1)}${
      "writeKey" in this.#writeKey ? "," : ""
    }"batch":[`;
    const end = `],"sentAt":"${new Date().toISOString()}"}`;
    const frame = byteLength(start + end);
    const chunks: Entry[][] = [];
    let used = 0;
    for (const entry of entries) {
      const chunk = chunks.at(-1);
      const full = this.#hidden && used + 1 + entry.size > keepaliveLimit;
      if (chunk && !full) {
        chunk.push(entry);
        used += entry.size + 1;
      } else {
        chunks.push([entry]);
        used = frame + entry.size;
      }
    }
    await Promise.all(
      chunks.flatMap((chunk) => {
        const body = start + chunk.map(({ data }) => data).join(",") + end;
        const request = this.#sender.post(this.#address, body, this.#hidden);
        return chunk.map(({ settle }) => settle(request));
      })
    );
  };

  #hide(hidden: boolean) {
    this.#hidden = hidden;
    if (hidden) {
      quietly(this.flush(), console.error);
    }
  }
}

export const createBatch = (
  address: string,
  settings: Fields,
  sender: Sender,
  signal: AbortSignal
) => {
  const { config, strategy } = fieldsOf(settings.deliveryStrategy);
  return strategy === "batching"
    ? new Batch(address, fieldsOf(config), sender, signal)
    : undefined;
};
