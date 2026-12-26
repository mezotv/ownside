import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

import type { SessionRecordingOptions } from "./options.js";
import { TokenBuckets } from "./token-buckets.js";
import { clamp } from "./values.js";

const attributeChanges = 100;
const attributeRefill = 10;
const byteRefill = 25_600;

interface Hooks {
  find: (id: number) => Node | null;
  idOf: (node: Node) => number;
  /** An element changes too often. */
  limited: (id: number) => void;
  /** A change was too large to record. */
  oversized: () => void;
  snapshot: () => void;
}

/** Keep changes that never stop, or that are too large to play, out of a recording. */
export class MutationLimit {
  readonly #hooks: Hooks;
  readonly #attributes: TokenBuckets;
  readonly #reported = new Set<number>();
  /** In bytes. No size limit applies when this is zero. */
  readonly #capacity: number;
  readonly #refill: number;
  readonly #interval: number;
  #bytes: number;
  #time = Date.now();
  /** What frames may use on top of the bytes that are left. */
  #frameBytes: number;
  #lastSnapshot = Number.NEGATIVE_INFINITY;
  #timer: ReturnType<typeof setTimeout> | undefined;
  dropped = 0;
  oversized = 0;
  oversizedBytes = 0;

  constructor(
    page: SessionRecordingOptions,
    /** The time between two full snapshots, in milliseconds. */
    interval: number,
    hooks: Hooks
  ) {
    const size = clamp(
      page.__mutationThrottlerBucketSize ?? attributeChanges,
      0,
      100
    );
    const refill = page.__mutationThrottlerRefillRate ?? attributeRefill;
    this.#attributes = new TokenBuckets({
      interval: 1000,
      refill: clamp(refill, 0, size),
      size,
    });
    const capacity = page.__mutationBytesBucketSize ?? 0;
    this.#capacity = Number.isFinite(capacity) ? Math.max(capacity, 0) : 0;
    this.#refill = page.__mutationBytesRefillRate ?? byteRefill;
    this.#bytes = this.#capacity;
    this.#frameBytes = this.#capacity;
    this.#interval = interval;
    this.#hooks = hooks;
  }

  /** Count changes inside a drawing together. */
  #owner(id: number) {
    const node = this.#hooks.find(id);
    const drawing =
      node instanceof Element && node.nodeName !== "svg"
        ? node.closest("svg")
        : null;
    return drawing ? this.#hooks.idOf(drawing) : id;
  }
  #allows(id: number) {
    const isAllowed = this.#attributes.spend(String(id));
    if (!isAllowed && !this.#reported.has(id)) {
      this.#reported.add(id);
      this.#hooks.limited(id);
    }
    return isAllowed;
  }
  /** Whether the size of a change fits in what is left. */
  #fits(event: ReplayEvent, isFrame: boolean) {
    if (this.#capacity === 0) {
      return true;
    }
    const now = Date.now();
    const elapsed = Math.max(now - this.#time, 0);
    this.#bytes = Math.min(
      this.#capacity,
      this.#bytes + (elapsed / 1000) * this.#refill
    );
    this.#time = now;
    const size = JSON.stringify(event).length;
    const shared = isFrame ? Math.min(size, this.#bytes) : size;
    const extra = size - shared;
    if (shared > this.#bytes || extra > this.#frameBytes) {
      this.#drop(size);
      return false;
    }
    this.#bytes -= shared;
    this.#frameBytes -= extra;
    return true;
  }
  #drop(size: number) {
    if (this.oversized === 0) {
      this.#hooks.oversized();
    }
    this.oversized += 1;
    this.oversizedBytes += size;
    // Only a full snapshot can show what the dropped change did.
    const delay = this.#interval - (Date.now() - this.#lastSnapshot);
    this.#timer ??= setTimeout(
      () => {
        this.#timer = undefined;
        this.#lastSnapshot = Date.now();
        this.#hooks.snapshot();
      },
      Math.max(delay, 0)
    );
  }

  /** Return the event without the dropped changes, or nothing when none remain. */
  apply(event: ReplayEvent): ReplayEvent | undefined {
    if (
      event.type !== EventType.IncrementalSnapshot ||
      event.data.source !== IncrementalSource.Mutation
    ) {
      return event;
    }
    const { data } = event;
    const attributes = data.attributes.filter(({ id }) =>
      this.#allows(this.#owner(id))
    );
    const lost = data.attributes.length - attributes.length;
    this.dropped += lost;
    const left =
      attributes.length +
      data.adds.length +
      data.removes.length +
      data.texts.length;
    if (lost > 0 && left === 0) {
      return;
    }
    const kept = lost > 0 ? { ...event, data: { ...data, attributes } } : event;
    return this.#fits(kept, data.isAttachIframe === true) ? kept : undefined;
  }
  /** A full snapshot was taken, which shows everything that was dropped. */
  reset() {
    this.stop();
    this.#reported.clear();
    this.#frameBytes = this.#capacity;
    this.#lastSnapshot = Date.now();
  }
  stop() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
