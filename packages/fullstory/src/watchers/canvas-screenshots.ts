import { every } from "@ownside/core/client";

import { resourceTypes } from "../resources.js";
import { nextTask } from "../schedule.js";
import type { Scope } from "../scope.js";
import type { Operation, Thing } from "./canvas-values.js";

const interval = 1000;
const compressed = { quality: 0.8, type: "image/webp" };

const imageOf = async (canvas: HTMLCanvasElement, compress: boolean) => {
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  if (compress) {
    canvas.toBlob(resolve, compressed.type, compressed.quality);
  } else {
    canvas.toBlob(resolve);
  }
  return await promise;
};

/** Upload how canvases look instead of what was drawn on them. */
export class CanvasScreenshots {
  readonly #scope: Scope;
  readonly #write: (id: number, operation: Operation) => void;
  readonly #hides: (canvas: HTMLCanvasElement) => boolean;
  /** Canvases that show, or can repeat, something from a private one. */
  readonly #mixed = new WeakSet<object>();
  readonly #busy = new WeakSet<HTMLCanvasElement>();
  readonly #canvases = new Set<HTMLCanvasElement>();
  readonly #changed = new Set<HTMLCanvasElement>();
  readonly #last = new WeakMap<HTMLCanvasElement, string>();

  constructor(
    scope: Scope,
    write: (id: number, operation: Operation) => void,
    hides: (canvas: HTMLCanvasElement) => boolean
  ) {
    this.#scope = scope;
    this.#write = write;
    this.#hides = hides;
    every(scope.signal, interval, () => scope.guard(this.#takeAll));
  }

  readonly add = (canvas: HTMLCanvasElement) => {
    this.#canvases.add(canvas);
    this.#changed.add(canvas);
  };

  /** An image of a visible canvas would also show what a private one gave to it. */
  follow(canvas: HTMLCanvasElement, used: Thing[]) {
    if (
      !this.#mixed.has(canvas) &&
      used.some((value) => value !== canvas && this.#isPrivate(value))
    ) {
      this.#mixed.add(canvas);
    }
  }

  #isPrivate(value: Thing) {
    return (
      this.#mixed.has(value) ||
      (value instanceof this.#scope.view.HTMLCanvasElement &&
        this.#hides(value))
    );
  }

  readonly #takeAll = () => {
    const { signal, tree } = this.#scope;
    for (const canvas of this.#canvases) {
      const record = tree.get(canvas);
      if (!record || !tree.openId(canvas) || !canvas.isConnected) {
        this.#canvases.delete(canvas);
        this.#changed.delete(canvas);
      } else if (this.#isPrivate(canvas)) {
        // An image would show the text that the rules hide.
        this.#changed.delete(canvas);
      } else if (this.#changed.has(canvas) && !this.#busy.has(canvas)) {
        this.#changed.delete(canvas);
        this.#busy.add(canvas);
        nextTask(signal, () => {
          void this.#take(canvas);
        });
      }
    }
  };

  /** A rule can hide the canvas at any time, so look again after each wait. */
  #openId(canvas: HTMLCanvasElement) {
    const { signal, tree } = this.#scope;
    return signal.aborted || this.#isPrivate(canvas) ? 0 : tree.openId(canvas);
  }

  async #take(canvas: HTMLCanvasElement) {
    const { page } = this.#scope;
    const compress = Boolean(page.settings.flags.CanvasWebpCompression);
    try {
      const blob = this.#openId(canvas)
        ? await imageOf(canvas, compress)
        : null;
      const src =
        blob &&
        this.#openId(canvas) &&
        (await page.resources.addBlob(blob, resourceTypes.canvas));
      const id = this.#openId(canvas);
      if (src && id && src !== this.#last.get(canvas)) {
        this.#last.set(canvas, src);
        const image = { ctor: "HTMLImageElement", src };
        this.#write(id, ["2d", 1, "drawImage", [image, 0, 0], 0]);
      }
    } catch {
      // The browser does not let scripts read a canvas with images of other sites.
    }
    this.#busy.delete(canvas);
  }
}
