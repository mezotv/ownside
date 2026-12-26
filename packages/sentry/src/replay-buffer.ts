import { canCompress, compress } from "@ownside/replay/compress";

import { toMilliseconds } from "./replay-events.js";
import type { RecordedEvent } from "./replay-events.js";

const largest = 20_000_000;

/** The recording since the last segment was sent. */
export class ReplayBuffer {
  #events: string[] = [];
  #earliest: number | undefined;
  #size = 0;
  readonly #compress: boolean;
  hasCheckout = false;
  /** Set after an overflow. Only a full snapshot can start the recording again. */
  waitForCheckout = false;
  #ready = false;

  constructor(useCompression: boolean) {
    this.#compress = useCompression && canCompress();
    setTimeout(() => {
      this.#ready = this.#compress;
    }, 0);
  }
  get hasEvents() {
    return this.#events.length > 0;
  }
  /** What Sentry's settings event reports. It is false in the first one. */
  get compressing() {
    return this.#ready;
  }
  get earliest() {
    return this.#earliest;
  }
  /** Add an event, or return false when the segment would become too large. */
  add(event: RecordedEvent) {
    const text = JSON.stringify(event);
    this.#size += text.length;
    if (this.#size > largest) {
      return false;
    }
    const time = toMilliseconds(event.timestamp);
    this.#earliest = Math.min(this.#earliest ?? time, time);
    this.#events.push(text);
    return true;
  }
  clear() {
    this.#events = [];
    this.#earliest = undefined;
    this.#size = 0;
    this.hasCheckout = false;
  }
  /** Take everything out as JSON, compressed as zlib data where possible. */
  async finish() {
    const text = `[${this.#events.join(",")}]`;
    this.clear();
    if (this.#compress) {
      try {
        return await compress(text, "deflate");
      } catch {
        // Send the text itself.
      }
    }
    return text;
  }
}
