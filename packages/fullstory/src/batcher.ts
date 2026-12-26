import { later } from "@ownside/core/client";

/** Collect items and hand them over together after a while. */
export class Batcher<Item> {
  readonly #deliver: (items: Item[]) => void;
  readonly #delay: number;
  readonly #signal: AbortSignal;
  #items: Item[] = [];
  #cancel: (() => void) | undefined;

  constructor(
    signal: AbortSignal,
    delay: number,
    deliver: (items: Item[]) => void
  ) {
    this.#signal = signal;
    this.#delay = delay;
    this.#deliver = deliver;
  }

  add(item: Item) {
    this.#items.push(item);
    this.#cancel ??= later(this.#signal, this.#delay, this.flush);
  }

  readonly flush = () => {
    this.#cancel?.();
    this.#cancel = undefined;
    const items = this.#items;
    this.#items = [];
    if (items.length > 0) {
      this.#deliver(items);
    }
  };
}
