import { EnvelopeBuffer, isRecent } from "./buffer.js";
import type { Envelope } from "./envelopes.js";

const largestInMemory = 50_000_000;

/** A buffer that keeps in memory what does not fit in web storage. */
export class OutgoingBuffer extends EnvelopeBuffer {
  #overflow: Envelope[] = [];
  override get size() {
    return super.size + this.#overflow.length;
  }
  override peek(count: number) {
    return [...super.peek(count).filter(isRecent), ...this.#overflow].slice(
      0,
      count
    );
  }
  override drop(count: number) {
    const fromMemory = Math.min(this.#overflow.length, count);
    this.#overflow = this.#overflow.slice(fromMemory);
    super.drop(count - fromMemory);
  }
  override add(envelopes: readonly Envelope[]) {
    const rest = super.add(envelopes);
    const size = JSON.stringify([...this.#overflow, ...rest]).length;
    if (size <= largestInMemory) {
      this.#overflow.push(...rest);
      return [];
    }
    return rest;
  }
}
