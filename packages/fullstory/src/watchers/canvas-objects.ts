import type { Fields, Value } from "@ownside/core/values";

export type Drawn = HTMLCanvasElement | OffscreenCanvas;

export const isObject = (value: Value): value is Fields | Value[] =>
  value === Object(value);

/** Number the objects that a context made, so that later instructions can name them. */
export class CanvasObjects {
  readonly #made = new WeakMap<object, [canvas: Drawn, number: number]>();
  #next = 1;

  get(value: Fields | Value[]) {
    return this.#made.get(value);
  }

  add(canvas: Drawn, value: Value) {
    if (!isObject(value)) {
      return 0;
    }
    const known = this.#made.get(value);
    if (known) {
      return known[1];
    }
    const number = this.#next;
    this.#next += 1;
    this.#made.set(value, [canvas, number]);
    return number;
  }
}
