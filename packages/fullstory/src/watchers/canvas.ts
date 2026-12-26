import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import { privacyLevels } from "../blocks.js";
import { afterCall, afterSet } from "../hooks.js";
import { kinds } from "../kinds.js";
import { isExcluded } from "../nodes.js";
import type { NodeRecord } from "../nodes.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { CanvasObjects, isObject } from "./canvas-objects.js";
import type { Drawn } from "./canvas-objects.js";
import { CanvasScreenshots } from "./canvas-screenshots.js";
import { ArgumentWriter, copiesPixels } from "./canvas-values.js";
import type { CanvasSource, Operation } from "./canvas-values.js";

const feature = 15;
const screenshotFeature = 16;
const screenshotMode = 2;
/** How long to keep what was drawn on a canvas that is not on the page. */
const detachedTime = 5000;
/** These only read. */
const ignored = new Set([
  "getError",
  "getImageData",
  "getTransform",
  "isBuffer",
  "isContextLost",
  "isEnabled",
  "isFramebuffer",
  "isProgram",
  "isRenderbuffer",
  "isShader",
  "isTexture",
  "measureText",
]);

/** Busy canvases could fill the recording, so limit how much all of them write. */
const createBudget = () => {
  const largest = 200_000;
  const perMillisecond = 2;
  let left = largest;
  let last = Date.now();
  return (cost: number) => {
    const now = Date.now();
    left = Math.min(largest, left + (now - last) * perMillisecond);
    last = now;
    const fits = left >= cost;
    left -= fits ? cost : 0;
    return fits;
  };
};

/** The recording can start after a page changed the transform of its canvas. */
const startOf = (canvas: Drawn): Operation[] => {
  // SAFETY: Both kinds of canvas give a context with the same transform.
  const context = canvas.getContext("2d") as CanvasRenderingContext2D | null;
  const transform = context?.getTransform();
  if (!transform || transform.isIdentity) {
    return [];
  }
  const { a, b, c, d, e, f } = transform;
  return [["2d", 1, "transform", [a, b, c, d, e, f], -1]];
};

/** Keep what contexts draw until their canvas is recorded. */
class CanvasLog {
  readonly #scope: Scope;
  readonly #screenshots: CanvasScreenshots | undefined;
  readonly #objects = new CanvasObjects();
  readonly #operations = new WeakMap<Drawn, Operation[]>();
  readonly #expires = new WeakMap<Drawn, number>();
  readonly #changed = new Set<Drawn>();
  readonly #detachedIds = new WeakMap<Drawn, number>();
  /** Canvases that were just recorded. */
  readonly #added: HTMLCanvasElement[] = [];
  readonly #flushing = new Map<Drawn, Value>();
  readonly #started = new WeakSet<Drawn>();
  /** Canvases that were private when they left the page. */
  readonly #private = new WeakSet<object>();
  readonly #fits = createBudget();
  readonly #source: CanvasSource;
  #cost = 0;
  #full = false;
  #next = 1;

  constructor(scope: Scope, takesScreenshots: boolean) {
    this.#scope = scope;
    this.#screenshots = takesScreenshots
      ? new CanvasScreenshots(
          scope,
          (id, operation) => this.#record(id, [operation]),
          (canvas) => this.#hides(canvas)
        )
      : undefined;
    this.#source = {
      flush: this.flush,
      image: (address) => {
        const url = scope.scrub.url(address);
        scope.urlIds.add(url);
        return url;
      },
      // SAFETY: The tree only looks the value up, so any other value gives 0.
      nodeId: (value) => scope.tree.id(value as Node),
      write: (canvas, operation) => {
        this.#record(this.#idOf(canvas), [operation]);
      },
    };
  }

  watch<Context extends { canvas: Drawn }>(
    context: string,
    prototype: Context
  ) {
    // SAFETY: These are the names of the methods and properties.
    for (const name of Object.keys(prototype) as (keyof Context & string)[]) {
      if (ignored.has(name)) {
        continue;
      }
      const field = Object.getOwnPropertyDescriptor(prototype, name);
      if (field?.value && isCallable(field.value)) {
        afterCall(this.#scope, prototype, name, ({ canvas }, args, result) => {
          // A method that found nothing leaves nothing to repeat.
          if (result !== null) {
            // SAFETY: Numbering accepts any result, and only keeps objects.
            const number = this.#objects.add(canvas, result as Value);
            // SAFETY: The description checks each value before it reads it.
            const values = [...(args as Value[])];
            this.#add(canvas, [context, 1, name, values, number]);
          }
        });
      } else if (field?.set) {
        afterSet(this.#scope, prototype, name, ({ canvas }, value) => {
          // SAFETY: The description checks the value before it reads it.
          this.#add(canvas, [context, 0, name, [value as Value], 0]);
        });
      }
    }
  }

  add(canvas: HTMLCanvasElement) {
    this.#added.push(canvas);
  }

  remove(record: NodeRecord) {
    if (record.masked || isExcluded(record)) {
      this.#private.add(record.node);
    }
  }

  /** Write what was drawn on a canvas, and give the number of the canvas. */
  readonly flush = (canvas: Drawn, masked: boolean): Value => {
    if (this.#flushing.has(canvas)) {
      return this.#flushing.get(canvas);
    }
    if (this.#isElement(canvas)) {
      this.#screenshots?.add(canvas);
    }
    const id = this.#idOf(canvas);
    this.#flushing.set(canvas, id);
    if (!this.#isUnrecorded(canvas)) {
      this.#write(canvas, id, masked || this.#hides(canvas));
    }
    this.#flushing.delete(canvas);
    return id;
  };

  readonly collect = () => {
    const { tree } = this.#scope;
    for (const canvas of this.#changed) {
      const id = this.#nodeId(canvas);
      if (!id && (!this.#isElement(canvas) || canvas.isConnected)) {
        this.#private.add(canvas);
        this.#operations.delete(canvas);
        this.#forget(canvas);
      } else if (id && !this.#screenshots) {
        if (!this.#isUnrecorded(canvas)) {
          this.#write(canvas, id, this.#hides(canvas));
        }
      } else if (Date.now() > (this.#expires.get(canvas) ?? Infinity)) {
        this.#forget(canvas);
      }
    }
    // Like the original, repeat what was drawn before a canvas joined the recording.
    for (const canvas of this.#added.splice(0)) {
      if (tree.openId(canvas)) {
        this.flush(canvas, false);
      }
    }
  };

  /** The rules leave the content of this canvas out, also when it is drawn on another one. */
  #isUnrecorded(canvas: Drawn) {
    if (!this.#isElement(canvas)) {
      return false;
    }
    const { tree } = this.#scope;
    return (
      (canvas.isConnected && !tree.openId(canvas)) ||
      tree.privacyNow(canvas) === privacyLevels.exclude
    );
  }

  /** Whether a canvas is private now, or was the last time it was on the page. */
  #hides(canvas: Drawn) {
    return (
      this.#isElement(canvas) &&
      (this.#scope.tree.hides(canvas) ||
        (!canvas.isConnected && this.#private.has(canvas)))
    );
  }

  #isElement(canvas: Drawn): canvas is HTMLCanvasElement {
    return canvas instanceof this.#scope.view.HTMLCanvasElement;
  }

  #nodeId(canvas: Drawn) {
    return this.#isElement(canvas) ? this.#scope.tree.openId(canvas) : 0;
  }

  #forget(canvas: Drawn) {
    this.#changed.delete(canvas);
    this.#expires.delete(canvas);
  }

  #add(canvas: Drawn, operation: Operation) {
    if (this.#screenshots) {
      if (this.#isElement(canvas)) {
        this.#screenshots.add(canvas);
        this.#screenshots.follow(
          canvas,
          // A pattern stands for the canvas that made it.
          operation[3]
            .filter(isObject)
            .map((value) => this.#objects.get(value)?.[0] ?? value)
        );
      }
      return;
    }
    this.#changed.add(canvas);
    if (!this.#expires.has(canvas)) {
      this.#expires.set(canvas, Date.now() + detachedTime);
    }
    const operations = this.#operations.get(canvas);
    if (operations) {
      operations.push(operation);
    } else {
      this.#operations.set(canvas, [operation]);
    }
  }

  /** Canvases that are not on the page have numbers of their own. */
  #idOf(canvas: Drawn): Value {
    const node = this.#nodeId(canvas);
    if (node) {
      return node;
    }
    const known = this.#detachedIds.get(canvas);
    if (known) {
      return { id: known };
    }
    const id = this.#next;
    this.#next += 1;
    this.#detachedIds.set(canvas, id);
    const { height, width } = canvas;
    this.#scope.record(kinds.canvasSize, [{ id }, width, height]);
    return { id };
  }

  #write(canvas: Drawn, id: Value, masked: boolean) {
    this.#forget(canvas);
    // The replay starts from an empty canvas each time, so earlier instructions stay in the list.
    const operations = this.#operations.get(canvas) ?? [];
    if (operations.length === 0 || this.#full) {
      return;
    }
    const writer = new ArgumentWriter(
      canvas,
      masked,
      this.#objects,
      this.#source
    );
    const described = operations
      .filter((operation) => !(masked && copiesPixels(operation)))
      .map((operation) => writer.describe(operation));
    this.#cost += writer.cost;
    if (!this.#started.has(canvas)) {
      this.#started.add(canvas);
      if (operations.some(([context]) => context === "2d")) {
        described.unshift(...startOf(canvas));
      }
    }
    this.#record(id, described);
  }

  #record(id: Value, operations: Operation[]) {
    if (this.#full) {
      return;
    }
    this.#full = !this.#fits(this.#cost);
    this.#cost = 0;
    if (!this.#full) {
      this.#scope.record(kinds.canvas, [id, operations]);
    }
  }
}

/** Record what a page draws, as instructions or as images. */
export const watchCanvas: CreateWatcher = (scope) => {
  const { collect, page, record, view } = scope;
  const mode = page.settings.flags.CanvasWatcherMode;
  if (!mode) {
    return;
  }
  const takesScreenshots = mode === screenshotMode;
  const log = new CanvasLog(scope, takesScreenshots);
  const contexts = [
    ["2d", view.CanvasRenderingContext2D],
    ["webgl", view.WebGLRenderingContext],
    ["webgl2", view.WebGL2RenderingContext],
  ] as const;
  for (const [name, constructor] of contexts) {
    if (constructor) {
      log.watch<{ canvas: Drawn }>(name, constructor.prototype);
    }
  }
  record(kinds.features, [feature, true, screenshotFeature, takesScreenshots]);
  collect(log.collect);
  return {
    onAdd({ node }) {
      if (node instanceof view.HTMLCanvasElement) {
        log.add(node);
      }
    },
    onRemove: (removed) => log.remove(removed),
  };
};
