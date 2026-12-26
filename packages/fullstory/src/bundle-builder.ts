import type { Value } from "@ownside/core/values";

import { TokenEncoder } from "./encoder.js";
import { frameKey } from "./events.js";
import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";

export interface Bundle {
  body: string;
  seq: number;
}

const maximumLength = 256_000;
/** Events that say nothing about the page on their own do not cause an upload. */
const inert = new Set<number>([
  kinds.performance,
  kinds.request,
  kinds.performanceFull,
]);

export interface BuilderOptions {
  /** Upload also when only inert events were recorded. */
  forced: boolean;
  /** Replace repeated tokens by their positions. */
  shorten: boolean;
  /** Hold events until a bundle is full, to save requests. */
  thrifty: boolean;
}

/** Turn events into numbered bundles. */
export class BundleBuilder {
  readonly #encoders = new Map<string, TokenEncoder>();
  readonly #options: BuilderOptions;
  readonly #marker: Value[];
  #events: [event: RecordedEvent, text: string][] = [];
  #useful = false;
  #seq = 1;

  constructor(options: BuilderOptions, marker: Value[]) {
    this.#options = options;
    this.#marker = marker;
  }

  add(event: RecordedEvent) {
    this.#useful ||= !inert.has(event.Kind);
    this.#events.push([event, JSON.stringify(this.#encode(event))]);
  }

  /** Give the next bundle. With `flush` it takes all events and does not wait for more. */
  next({ flush = false, patient = true } = {}): Bundle | undefined {
    const wanted = flush || this.#options.forced || this.#useful;
    if (this.#events.length === 0 || !wanted) {
      return undefined;
    }
    let length = 0;
    let count = 0;
    const limit = flush ? Number.POSITIVE_INFINITY : maximumLength;
    while (count < this.#events.length && length <= limit) {
      length += this.#events[count]?.[1].length ?? 0;
      count += 1;
    }
    const waits = this.#options.thrifty && patient && !flush;
    if (waits && length <= maximumLength) {
      return undefined;
    }
    const taken = this.#events.slice(0, count);
    this.#events = this.#events.slice(count);
    this.#useful &&= this.#events.length > 0;
    return this.#close(taken);
  }

  #close(taken: [event: RecordedEvent, text: string][]): Bundle {
    const [first] = taken[0] ?? [];
    const [last] = taken.at(-1) ?? [];
    const marker = {
      Args: this.#marker,
      FId: last?.FId,
      Kind: kinds.pageMarker,
      PIds: last?.PIds,
      When: last?.When ?? 0,
    };
    const events = [...taken.map(([, text]) => text), JSON.stringify(marker)];
    const seq = this.#seq;
    this.#seq += 1;
    return {
      body: `{"Seq":${seq},"When":${first?.When ?? 0},"Evts":[${events.join(",")}]}`,
      seq,
    };
  }

  #encode(event: RecordedEvent) {
    const frame = frameKey(event);
    if (event.Kind === kinds.document) {
      // Another document starts here.
      this.#encoders.delete(frame);
    }
    const isInsert = event.Kind === kinds.insert;
    if (!this.#options.shorten || (!isInsert && event.Kind !== kinds.shadow)) {
      return event;
    }
    const encoder = this.#encoders.get(frame) ?? new TokenEncoder();
    this.#encoders.set(frame, encoder);
    const position = isInsert ? 2 : 1;
    return {
      ...event,
      Args: event.Args.map((argument, index) =>
        index === position && Array.isArray(argument)
          ? encoder.encode(argument.map(String))
          : argument
      ),
    };
  }
}
