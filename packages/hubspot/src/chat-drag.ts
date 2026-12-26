import { placeInside } from "./chat-place.js";
import type { Edge } from "./chat-place.js";
import { glyph, node } from "./dom.js";

export interface DragOptions {
  /** The visitor let go of the chat. */
  dropped: () => void;
  edge: () => Edge;
  signal: AbortSignal;
}

/** Add a handle with which visitors drag a classic chat across the window. */
export const addDragHandle = (
  box: HTMLElement,
  { dropped, edge, signal }: DragOptions
) => {
  // The overlay keeps the frame from taking the pointer during a drag.
  const overlay = node("div", { class: "hs-drag-overlay" });
  const handle = node(
    "div",
    { class: "hs-drag-handle", title: "Drag" },
    glyph("M3 4v.1M9 4v.1M3 10v.1M9 10v.1M3 16v.1M9 16v.1", {
      id: "hs-drag-handle-dots",
    })
  );
  const [dots] = handle.children;
  dots?.setAttribute("aria-hidden", "true");
  dots?.setAttribute("height", "20");
  dots?.setAttribute("viewBox", "0 0 12 20");
  dots?.setAttribute("width", "12");
  box.append(overlay, handle);
  box.style.setProperty("user-select", "none");
  let grip: { across: number; up: number } | undefined;
  handle.addEventListener(
    "mousedown",
    (event) => {
      event.preventDefault();
      const { bottom, left, right } = box.getBoundingClientRect();
      grip = {
        across:
          edge() === "right" ? right - event.clientX : event.clientX - left,
        up: bottom - event.clientY,
      };
      overlay.style.setProperty("display", "block");
      handle.style.setProperty("cursor", "grabbing");
    },
    { signal }
  );
  window.addEventListener(
    "mousemove",
    ({ clientX, clientY }) => {
      if (!grip) {
        return;
      }
      const side = edge();
      const { clientHeight, clientWidth } =
        document.scrollingElement ?? document.documentElement;
      placeInside(box, side, {
        bottom: clientHeight - clientY - grip.up,
        horizontal:
          (side === "right" ? clientWidth - clientX : clientX) - grip.across,
      });
    },
    { signal }
  );
  const drop = () => {
    if (grip) {
      grip = undefined;
      handle.style.setProperty("cursor", "grab");
      overlay.style.setProperty("display", "none");
      dropped();
    }
  };
  window.addEventListener("mouseup", drop, { signal });
  window.addEventListener("mouseleave", drop, { signal });
  return handle;
};
