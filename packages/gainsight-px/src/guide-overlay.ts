import { withOpacity } from "./colors.js";
import type { OverlayLook } from "./guide-steps.js";
import { lengthOf } from "./placement.js";
import type { Settings } from "./settings.js";

const blocker = "apt-guide-target-block";
const pixels = (value: number) => `${value}px`;
const partOf = (name: string) => {
  const part = document.createElement("div");
  part.className = `apt-guide-overlay-${name}`;
  part.style.display = "none";
  part.style.visibility = "hidden";
  return part;
};

/** Four boxes that cover the page around the element of a step. */
export class GuideOverlay {
  readonly #bottom = partOf("bottom");
  readonly #left = partOf("left");
  readonly #right = partOf("right");
  readonly #top = partOf("top");
  readonly #parts = [this.#top, this.#bottom, this.#left, this.#right];
  constructor(settings: Settings, signal: AbortSignal) {
    const attach = () => settings.root.append(...this.#parts);
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", attach, { signal });
    } else {
      attach();
    }
    signal.addEventListener(
      "abort",
      () => {
        for (const part of this.#parts) {
          part.remove();
        }
      },
      { once: true }
    );
  }
  #setVisible(isVisible: boolean) {
    for (const { style } of this.#parts) {
      style.display = isVisible ? "block" : "none";
      style.visibility = isVisible ? "visible" : "hidden";
    }
  }
  hide() {
    this.#setVisible(false);
  }
  reveal() {
    this.#setVisible(true);
  }
  /** Leave an opening for an element, and optionally stop clicks on it. */
  cover(
    area: DOMRect,
    { color, fill, isBlocking, padding }: OverlayLook,
    root: Element,
    layer: number
  ) {
    const { innerHeight: high, innerWidth: wide } = window;
    const start = Math.max(area.left - padding, 0);
    const end = area.left + area.width + padding;
    const left = area.left === 0 ? 0 : start;
    this.#top.style.top = "0px";
    this.#top.style.height = pixels(
      area.top === 0 ? 0 : Math.max(area.top - padding, 0)
    );
    this.#bottom.style.top = pixels(area.top + padding + area.height);
    this.#bottom.style.height = pixels(
      area.bottom === 0 ? 0 : high - lengthOf(this.#bottom.style.top)
    );
    this.#left.style.left = "0px";
    this.#left.style.width = pixels(left);
    this.#right.style.left = pixels(end);
    this.#right.style.width = pixels(area.right === 0 ? 0 : wide - end);
    for (const { style } of [this.#left, this.#right]) {
      style.top = "0px";
      style.height = pixels(high);
    }
    for (const { style } of [this.#top, this.#bottom]) {
      style.left = pixels(left);
      style.width = pixels(end - left);
    }
    for (const { style } of this.#parts) {
      if (color) {
        style.background = withOpacity(color, fill / 100);
      }
      style.zIndex = layer > 0 ? String(layer) : "";
    }
    this.reveal();
    root.querySelector(`:scope > .${blocker}`)?.remove();
    if (isBlocking) {
      const block = document.createElement("div");
      block.className = blocker;
      block.style.left = pixels(area.left - padding);
      block.style.width = pixels(area.width + 2 * padding);
      block.style.height = pixels(area.height + 2 * padding);
      block.style.top = pixels(area.top - padding);
      root.append(block);
    }
  }
  /** Keep clicks on the overlay from the page. */
  swallow(signal: AbortSignal) {
    for (const name of ["click", "mousedown", "mouseup", "touchstart"]) {
      document.addEventListener(
        name,
        (event) => {
          const { target } = event;
          if (
            target instanceof Element &&
            (this.#parts.some((part) => part === target) ||
              target.classList.contains(blocker))
          ) {
            event.stopImmediatePropagation();
          }
        },
        { signal }
      );
    }
  }
}
export const isInBlocker = (target: Element) =>
  target.closest(`.${blocker}`) !== null;
