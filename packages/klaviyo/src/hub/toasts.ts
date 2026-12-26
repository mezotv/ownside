import { later } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";

import type { ToastOptions } from "./context.js";
import { drawIcon } from "./icons.js";
import { button, iconButton, inline } from "./parts.js";

const lifetime = 6000;

/** Short messages in the corner of the page, one after the other. */
export class Toasts {
  private readonly closeLabel: string;
  private readonly node = element("div", { class: "k-toasts k-reset" });
  private readonly signal: AbortSignal;
  private stop: (() => void) | undefined;
  private readonly waiting: [text: string, options: ToastOptions][] = [];

  constructor(signal: AbortSignal, closeLabel: string) {
    this.closeLabel = closeLabel;
    this.signal = signal;
    signal.addEventListener("abort", () => this.node.remove(), { once: true });
  }

  show(text: string, options: ToastOptions = {}) {
    if (this.signal.aborted) {
      return;
    }
    this.waiting.push([text, options]);
    if (!this.stop) {
      this.next();
    }
  }

  private next() {
    const [toast] = this.waiting.splice(0, 1);
    if (toast) {
      this.draw(...toast);
    }
  }

  private draw(text: string, { action, icon }: ToastOptions) {
    const close = () => {
      this.stop?.();
      this.stop = undefined;
      this.node.replaceChildren();
      this.next();
    };
    const mark = icon && drawIcon(icon === "good" ? "checked" : "close", 20);
    if (icon === "good") {
      mark?.classList.add("k-toast-good");
    }
    const toast = element(
      "div",
      {
        class: "kl-hub-toast kl-hub-surface-content k-hub-toast",
        role: "alert",
      },
      mark,
      inline("small", text, { className: "k-grow" }),
      action
        ? button(action.text, {
            onClick: () => {
              close();
              action.onClick();
            },
            size: "small",
            variant: "tertiary",
          })
        : undefined,
      iconButton("close", this.closeLabel, close, { size: "small" })
    );
    if (!this.node.isConnected) {
      document.body.append(this.node);
    }
    this.node.replaceChildren(toast);
    this.stop = later(this.signal, lifetime, close);
  }
}
