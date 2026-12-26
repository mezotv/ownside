import { isFlag, isNumber, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { maskText } from "../scrub.js";
import { isObject } from "./canvas-objects.js";
import type { CanvasObjects, Drawn } from "./canvas-objects.js";

/** A drawing instruction: context, 0 for a property or 1 for a call, name, arguments, result. */
export type Operation = [
  context: string,
  type: 0 | 1,
  name: string,
  args: Value[],
  result: number,
];
/** What a page can pass to a context. */
export type Thing = Drawn | Fields | Node | Value[];

const numbers =
  /^\[object (?:(?:Int|Uint)(?:8|16|32)|Uint8Clamped|Float(?:32|64)|Big(?:Int|Uint)64)Array\]$/u;
/** What these get as text names a part of a program or a way to draw. Any other text is shown. */
const structural = new Set([
  "bindAttribLocation",
  "clip",
  "createPattern",
  "drawFocusIfNeeded",
  "fill",
  "getAttribLocation",
  "getExtension",
  "getFragDataLocation",
  "getUniformBlockIndex",
  "getUniformIndices",
  "getUniformLocation",
  "isPointInPath",
  "isPointInStroke",
  "shaderSource",
  "transformFeedbackVaryings",
]);
const pixelCalls = /^(?:putImageData|(?:compressed)?tex(?:Sub)?Image[23]D)$/iu;
/** Binding one of these before it is known means that it was created before the recording. */
const creators = new Map([
  ["bindBuffer", "createBuffer"],
  ["bindTexture", "createTexture"],
]);

// SAFETY: Callers have checked the constructor.
const asDrawn = (value: Thing) => value as Drawn;
const constructorOf = (value: Fields | Value[]) => {
  // SAFETY: Only the name is read, and objects without a prototype have none.
  const prototype = Object.getPrototypeOf(value) as {
    constructor?: { name?: string };
  } | null;
  return prototype?.constructor?.name;
};

export interface CanvasSource {
  /** Write what was drawn on another canvas, and name it. */
  flush: (canvas: Drawn, masked: boolean) => Value;
  image: (url: string) => string;
  nodeId: (value: Thing) => number;
  write: (canvas: Drawn, operation: Operation) => void;
}

/** Pixels can show the same text as the instructions that a mask changes. */
export const copiesPixels = ([_context, type, name, args]: Operation) =>
  type === 1 &&
  pixelCalls.test(name) &&
  args.some(
    (value) =>
      isObject(value) &&
      (ArrayBuffer.isView(value) ||
        value instanceof ArrayBuffer ||
        Object.prototype.toString.call(value) === "[object ImageData]")
  );

/** Describe the arguments of one drawing instruction. */
export class ArgumentWriter {
  /** A measure for how much was written. */
  cost = 0;
  readonly #canvas: Drawn;
  readonly #masked: boolean;
  readonly #objects: CanvasObjects;
  readonly #source: CanvasSource;

  constructor(
    canvas: Drawn,
    masked: boolean,
    objects: CanvasObjects,
    source: CanvasSource
  ) {
    this.#canvas = canvas;
    this.#masked = masked;
    this.#objects = objects;
    this.#source = source;
  }

  describe([context, type, name, args, result]: Operation): Operation {
    const hides = this.#masked && type === 1 && !structural.has(name);
    const seen = new WeakSet<object>();
    const write = (value: Value, masksText: boolean): Value => {
      if (isText(value)) {
        return masksText ? maskText(value) : value;
      }
      if (value === undefined) {
        return { undef: true };
      }
      if (!isPresent(value) || isNumber(value) || isFlag(value)) {
        return value;
      }
      if (!isObject(value)) {
        return Number(value);
      }
      seen.add(value);
      return this.#writeObject(
        value,
        [context, name],
        // The fields of an object can hold content, whatever the call does with it.
        (item, isField) => write(item, isField ? this.#masked : masksText),
        seen
      );
    };
    this.cost += args.length + 1;
    return [
      context,
      type,
      name,
      args.map((value) => write(value, hides)),
      result,
    ];
  }

  #writeObject(
    value: Fields | Value[],
    [context, method]: [string, string],
    write: (value: Value, isField: boolean) => Value,
    seen: WeakSet<object>
  ): Value {
    if (Array.isArray(value)) {
      this.cost += 2 * value.length + 1;
      return value.map((item) => write(item, false));
    }
    const ctor = constructorOf(value);
    const id = this.#source.nodeId(value);
    if (id) {
      return { ctor, id };
    }
    const known = this.#writeKnown(value, ctor);
    if (known) {
      return known;
    }
    const made = this.#objects.get(value);
    if (made) {
      return this.#refer(made);
    }
    if (numbers.test(Object.prototype.toString.call(value))) {
      this.cost += Number(value.length);
      return { ctor, typedArray: `[${String(value)}]` };
    }
    const creator = creators.get(method);
    if (creator && (ctor === "WebGLBuffer" || ctor === "WebGLTexture")) {
      const number = this.#objects.add(this.#canvas, value);
      this.#source.write(this.#canvas, [context, 1, creator, [], number]);
      return this.#refer([this.#canvas, number]);
    }
    const obj: Fields = {};
    // Objects of the browser have their fields on the prototype.
    // oxlint-disable-next-line guard-for-in -- Inherited fields are the ones that matter.
    for (const name in value) {
      const item = value[name];
      const isFunction = Object.prototype.toString
        .call(item)
        .endsWith("Function]");
      if (!isFunction && !(isObject(item) && seen.has(item))) {
        this.cost += 1;
        obj[name] = write(item, true);
      }
    }
    return { ctor, obj };
  }

  #writeKnown(value: Fields, ctor: string | undefined): Fields | undefined {
    if (ctor === "CanvasGradient") {
      return { ctor };
    }
    if (ctor === "HTMLImageElement") {
      const address = String(value.src);
      // These addresses are the picture itself, or can be read as long as the page is open.
      return this.#masked && /^(?:blob|data):/iu.test(address)
        ? { ctor, src: "" }
        : { ctor, src: this.#source.image(address) };
    }
    if (ctor === "HTMLCanvasElement") {
      return { ctor, srcId: this.#source.flush(asDrawn(value), this.#masked) };
    }
  }

  #refer([canvas, number]: [canvas: Drawn, number: number]) {
    this.#source.flush(canvas, this.#masked);
    return { ref: number };
  }
}
