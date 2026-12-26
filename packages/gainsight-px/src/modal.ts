import type { Settings } from "./settings.js";
import { firstTab, keepFocusOn, lastTab, onEnter } from "./tabbing.js";

export interface ModalOptions {
  closeClasses?: string[];
  content: Node;
  isFocused?: boolean;
  /** The app around the page hides the modal, which stays where it is. */
  isKept?: boolean;
  /** Runs before the modal closes. */
  onClosing?: () => void;
  onClosed?: () => void;
}
const isAnimated = (element: Element) => {
  const { animationDuration, animationName } = window.getComputedStyle(element);
  return (
    animationName !== "none" &&
    animationName !== "" &&
    animationDuration !== "0s"
  );
};

/** One box above the page, in the markup that styles of PX expect. */
export class Modal {
  readonly root = document.createElement("div");
  readonly overlay = document.createElement("div");
  readonly content = document.createElement("div");
  readonly closeButton = document.createElement("div");
  /** Ends when the modal closes. */
  readonly signal: AbortSignal;
  readonly #controller = new AbortController();
  readonly #onRemoved: () => void;
  readonly #options: ModalOptions;
  constructor(
    options: ModalOptions,
    settings: Settings,
    onRemoved: () => void
  ) {
    const { closeButton, content, overlay, root } = this;
    this.#options = options;
    this.#onRemoved = onRemoved;
    this.signal = this.#controller.signal;
    root.className = "vex vex-theme-os apt-vex";
    overlay.className = "vex-overlay";
    content.className = "vex-content";
    closeButton.className = [
      "vex-close",
      ...(options.closeClasses ?? [
        "aptr-engagement-close-btn",
        "px-close-button",
      ]),
    ].join(" ");
    closeButton.tabIndex = lastTab;
    closeButton.setAttribute("role", "button");
    closeButton.setAttribute("aria-label", "close");
    keepFocusOn(closeButton, this.signal, content);
    onEnter(closeButton, () => closeButton.click(), this.signal);
    closeButton.addEventListener("click", () => this.close(), {
      signal: this.signal,
    });
    content.append(options.content, closeButton);
    root.append(overlay, content);
    settings.root.append(root);
    if (settings.is("enableModalBodyScroll")) {
      settings.root.classList.add("apt-vex", "vex-open");
    }
    content.tabIndex = firstTab - 1;
    if (options.isFocused ?? true) {
      content.focus({ preventScroll: true });
    }
  }
  close() {
    if (this.signal.aborted) {
      return;
    }
    this.#options.onClosing?.();
    const isMoving = !this.#options.isKept && isAnimated(this.content);
    this.#controller.abort();
    if (isMoving) {
      this.root.addEventListener("animationend", () => this.#finish(), {
        once: true,
      });
      this.root.classList.add("vex-closing");
    } else {
      this.#finish();
    }
  }
  #finish() {
    if (!this.#options.isKept) {
      this.remove();
    }
    this.#options.onClosed?.();
  }
  /** Take the modal away without telling anyone. */
  remove() {
    this.#controller.abort();
    this.root.remove();
    this.#onRemoved();
  }
}
