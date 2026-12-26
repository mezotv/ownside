import { every } from "@ownside/core/client";

import { kinds } from "./events.js";
import type { RecordedEvent, Recorder } from "./events.js";
import {
  elementPosition,
  lowestSeen,
  pagePosition,
  pointIn,
  windowSize,
} from "./geometry.js";
import { isField, isFieldMasked, stars } from "./masking.js";
import type { Field } from "./masking.js";
import { selectorOf } from "./selector.js";

/** The recorder keeps only the last scroll, resize and movement in this time. */
const sampleTime = 200;

interface InputRecorderOptions {
  capturesText: () => boolean;
  elapsed: () => number;
  longestText: () => number;
  /** The visitor clicked or scrolled. */
  onActivity: (kind: "click" | "scroll") => void;
  record: Recorder;
  recordsMovements: () => boolean;
  signal: AbortSignal;
}

/** Records clicks, movements, scrolling and fields. */
export class InputRecorder {
  readonly #options: InputRecorderOptions;
  #hasMoved = false;
  #lastElementScroll: RecordedEvent | undefined;
  #lastMove: RecordedEvent | undefined;
  #lastResize: RecordedEvent | undefined;
  #lastScroll: RecordedEvent | undefined;
  #lowest = 0;
  #inputs: AbortController | undefined;
  #fields: AbortController | undefined;

  constructor(options: InputRecorderOptions) {
    this.#options = options;
  }

  /** How far down the page the visitor has seen, in thousandths. */
  get lowest() {
    this.#lowest ||= lowestSeen();
    return this.#lowest;
  }

  #place(kind: number, { x, y }: { x: number; y: number }, element?: Element) {
    const target = element && ([["s", selectorOf(element)]] as const);
    return [
      ["ti", this.#options.elapsed()],
      ["ty", kind],
      ...(target ?? []),
      ["x", x],
      ["y", y],
    ] satisfies RecordedEvent;
  }

  readonly #onScroll = ({ target, type }: Event) => {
    this.#options.onActivity("scroll");
    if (type === "scroll" && target !== document) {
      const position = target instanceof Element && elementPosition(target);
      if (position) {
        this.#lastElementScroll = this.#place(
          kinds.elementScroll,
          position,
          target
        );
      }
      return;
    }
    this.#lastScroll = this.#place(kinds.scroll, pagePosition());
    this.#lowest = Math.max(this.#lowest, lowestSeen());
  };

  readonly #onClick = (event: MouseEvent) => {
    this.#options.onActivity("click");
    if (event.target instanceof Element) {
      this.#lastMove = undefined;
      this.#options.record(
        "both",
        this.#place(kinds.click, pointIn(event.target, event), event.target)
      );
    }
  };

  readonly #onMove = (event: Event) => {
    // Touch events have no position of their own. Matomo skips them too.
    if (!(event instanceof MouseEvent) || !this.#options.recordsMovements()) {
      return;
    }
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element) {
      return;
    }
    const move = this.#place(kinds.pointer, pointIn(element, event), element);
    if (this.#hasMoved) {
      this.#lastMove = move;
      return;
    }
    this.#hasMoved = true;
    const [, ...rest] = move;
    this.#options.record("both", [["ti", 0], ...rest]);
  };

  readonly #flush = () => {
    const { record } = this.#options;
    for (const event of [this.#lastScroll, this.#lastElementScroll]) {
      if (event) {
        record("session", event);
      }
    }
    if (this.#lastResize) {
      record("session", this.#lastResize);
    }
    if (this.#lastMove) {
      record("both", this.#lastMove);
    }
    this.#forget();
  };

  #forget() {
    this.#lastElementScroll = undefined;
    this.#lastMove = undefined;
    this.#lastResize = undefined;
    this.#lastScroll = undefined;
  }

  start() {
    if (this.#inputs) {
      return;
    }
    this.#inputs = new AbortController();
    const signal = AbortSignal.any([this.#inputs.signal, this.#options.signal]);
    const options = { capture: true, passive: true, signal };
    every(signal, sampleTime, this.#flush);
    for (const type of ["scroll", "resize"]) {
      window.addEventListener(type, this.#onScroll, options);
    }
    window.addEventListener("mousedown", this.#onClick, options);
    window.addEventListener("mousemove", this.#onMove, options);
  }

  stop() {
    this.#inputs?.abort();
    this.#inputs = undefined;
    this.#lowest = 0;
    this.#forget();
  }

  #valueOf(field: Field) {
    const { capturesText, longestText } = this.#options;
    const text = field.value.slice(0, longestText());
    const isAllowed = field.matches("[data-matomo-unmask]");
    return isFieldMasked(field, capturesText(), !isAllowed)
      ? stars(text, field.getAttribute("type") === "password" && text !== "")
      : text;
  }

  readonly #onChange = ({ target }: Event) => {
    if (!isField(target)) {
      return;
    }
    const type = target.getAttribute("type")?.toLowerCase();
    const isChoice =
      target instanceof HTMLInputElement &&
      (type === "radio" || type === "checkbox");
    const isText = !isChoice && !(target instanceof HTMLSelectElement);
    if (isText && !this.#options.capturesText()) {
      return;
    }
    const chosen = isChoice && target.checked ? "1" : "0";
    const value = isText ? this.#valueOf(target) : target.value;
    this.#options.record("session", [
      ["ti", this.#options.elapsed()],
      ["ty", isText ? kinds.text : kinds.otherInput],
      ["s", selectorOf(target)],
      ["te", isChoice ? chosen : value],
    ]);
  };

  /** Sessions also need fields and the size of the window. */
  startFields() {
    this.#fields ??= new AbortController();
    const signal = AbortSignal.any([this.#fields.signal, this.#options.signal]);
    const options = { capture: true, signal };
    window.addEventListener("change", this.#onChange, options);
    window.addEventListener(
      "resize",
      () => {
        const { height, width } = windowSize();
        this.#lastResize = this.#place(kinds.resize, { x: width, y: height });
      },
      options
    );
  }

  stopFields() {
    this.#fields?.abort();
    this.#fields = undefined;
  }
}
