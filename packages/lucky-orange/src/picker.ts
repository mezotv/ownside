import type { Fields } from "@ownside/core/values";

import { eventElement, fingerprint } from "./describe.js";

const styles = {
  border: "4px solid #f3b244",
  borderRadius: "4px",
  boxShadow: "0 4px 8px 0 rgb(57 68 92 / 40%)",
  display: "none",
  pointerEvents: "none",
  position: "absolute",
  zIndex: "999999",
};

/** Let the dashboard choose an element of this page for an event rule. */
export const startPicker = (
  signal: AbortSignal,
  dashboard: Window,
  origin: string,
  /** Whether the site hides all text that no class shows. */
  scrambled: boolean
) => {
  const frame = document.createElement("div");
  frame.classList.add("lo-element-selector");
  Object.assign(frame.style, styles);
  document.body.append(frame);
  signal.addEventListener("abort", () => frame.remove(), { once: true });
  const post = (name: string, payload?: Fields) =>
    dashboard.postMessage(
      payload ? { loBridge: true, name, payload } : { loBridge: true, name },
      origin
    );
  document.addEventListener(
    "mouseover",
    (event) => {
      const box = eventElement(event)?.getBoundingClientRect();
      if (box) {
        Object.assign(frame.style, {
          display: "block",
          height: `${box.height}px`,
          left: `${box.left + window.scrollX}px`,
          top: `${box.top + window.scrollY}px`,
          width: `${box.width}px`,
        });
      }
    },
    { signal }
  );
  document.addEventListener(
    "mouseout",
    () => {
      frame.style.display = "none";
    },
    { signal }
  );
  document.addEventListener(
    "click",
    (event) => {
      // Shift lets a click through, so that people can navigate.
      const element = event.shiftKey ? undefined : eventElement(event);
      if (element) {
        event.preventDefault();
        event.stopPropagation();
        post("elementSelected", {
          fingerprint: fingerprint(element, document, scrambled),
        });
      }
    },
    { capture: true, signal }
  );
  post("ready");
};
