import { listOf, parseValue, textOf } from "@ownside/core/values";

import { readEnvelope } from "./envelopes.js";
import type { Envelope } from "./envelopes.js";
import type { Logger } from "./logger.js";
import { localStore } from "./stores.js";

const largestStored = 2_000_000;
const oldest = 7 * 86_400_000;
export const isRecent = ({ timestamp }: Envelope) =>
  timestamp >= Date.now() - oldest;

/** Messages in web storage that wait for delivery, shared by the tabs of a site. */
export class EnvelopeBuffer {
  readonly #key: string;
  readonly #logger: Logger;
  constructor(key: string, logger: Logger) {
    this.#key = key;
    this.#logger = logger;
    if (!this.#text()) {
      this.#write([]);
    }
  }
  get size() {
    return this.#stored().length;
  }
  /** Read without removing. Messages that Heap would refuse are skipped. */
  peek(count: number) {
    return this.#stored()
      .slice(0, count)
      .map(readEnvelope)
      .filter((entry) => entry !== undefined);
  }
  drop(count: number) {
    this.#write(this.#stored().slice(count));
  }
  /** Add messages while there is room. Returns those that did not fit. */
  add(envelopes: readonly Envelope[]) {
    const stored = this.#stored();
    let size = (this.#text() ?? "").length;
    const rest: Envelope[] = [];
    for (const entry of envelopes) {
      size += JSON.stringify(entry).length;
      if (size > largestStored) {
        rest.push(entry);
      } else {
        stored.push({ ...entry });
      }
    }
    try {
      this.#write(stored);
      return rest;
    } catch {
      this.#logger.warn("Heap could not store messages");
      return envelopes;
    }
  }
  remove() {
    localStore.remove(this.#key);
  }

  #text() {
    return textOf(localStore.get(this.#key));
  }
  #stored() {
    return listOf(parseValue(this.#text()));
  }
  #write(entries: ReturnType<typeof listOf>) {
    localStore.set(this.#key, JSON.stringify(entries));
  }
}
