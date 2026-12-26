import { later } from "@ownside/core/client";

import { queryValue } from "./urls.js";

export interface Popup {
  background?: number | undefined;
  /** 0 is the close button, 1 the backdrop and 2 both. */
  closing?: number | undefined;
  delay?: number | undefined;
  duration?: number | undefined;
  hideAnimation?: number | undefined;
  hideDuration?: number | undefined;
  onClosed?: (() => void) | undefined;
  opacity?: string | number | undefined;
  position?: number | undefined;
  removeOnClose?: boolean | undefined;
  showAnimation?: number | undefined;
  showDuration?: number | undefined;
}
const fade = 200;
const part = (className: string) => {
  const element = document.createElement("div");
  element.className = className;
  return element;
};
/** A click or key press on an element that acts as a button. */
export const onPress = (
  element: HTMLElement,
  signal: AbortSignal,
  press: () => void
) => {
  element.addEventListener("click", press, { signal });
  element.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        press();
      }
    },
    { signal }
  );
};
export const closeButton = (className: string) => {
  const button = part(className);
  button.tabIndex = 0;
  button.setAttribute("role", "button");
  button.setAttribute("aria-label", "Close");
  return button;
};

/** Overlays of campaigns. Only one is open at a time. */
export const createOverlays = (signal: AbortSignal) => {
  let open: ((pressed: boolean) => void) | undefined;
  return {
    closeAll: () => open?.(true),
    show(element: HTMLElement, options: Popup, opened: () => void) {
      if (open || queryValue("_dy_page_action_start")) {
        return;
      }
      const ending = new AbortController();
      const life = AbortSignal.any([signal, ending.signal]);
      const modal = part("dy-modal-container dy-act-overlay");
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      const backdrop = part("dy-modal-backdrop lb_overlay js_lb_overlay");
      backdrop.style.backgroundColor =
        options.background === 0 ? "black" : "white";
      const side = ["", " dy-modal-top", " dy-modal-bottom"][
        options.position ?? 0
      ];
      const wrapper = part(`dy-modal-wrapper${side ?? ""}`);
      const contents = part("dy-modal-contents");
      const button = closeButton("dy-lb-close");
      if (options.closing === 0 || options.closing === 2) {
        contents.append(button);
      }
      contents.append(element);
      modal.append(backdrop, wrapper);

      const close = (pressed: boolean) => {
        open = undefined;
        ending.abort();
        modal.style.opacity = "0";
        setTimeout(() => modal.remove(), fade);
        if (pressed) {
          options.onClosed?.();
        }
      };
      open = close;
      signal.addEventListener("abort", () => modal.remove(), {
        signal: ending.signal,
      });
      onPress(button, life, () => close(true));
      wrapper.addEventListener(
        "click",
        (event) => {
          if (event.target === wrapper) {
            event.stopPropagation();
            if (options.closing === 1 || options.closing === 2) {
              close(false);
            } else {
              event.preventDefault();
            }
          }
        },
        { signal: life }
      );
      const reveal = () => {
        wrapper.append(contents);
        opened();
      };
      document.body.append(modal);
      if (options.background === 2) {
        reveal();
        backdrop.style.display = "none";
      } else {
        later(life, 0, () => {
          backdrop.style.opacity = String(options.opacity ?? "");
          later(life, fade, reveal);
        });
      }
      if (options.duration && options.duration > 0) {
        later(life, options.duration, () => close(false));
      }
      later(life, 10, () => {
        contents.style.visibility = "visible";
      });
    },
  };
};
export type Overlays = ReturnType<typeof createOverlays>;
