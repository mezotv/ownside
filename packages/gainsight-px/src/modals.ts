import type { ModalOptions } from "./modal.js";
import { Modal } from "./modal.js";
import type { Settings } from "./settings.js";

/** The modals on the page. Escape closes the last one. */
export class Modals {
  readonly #open = new Set<Modal>();
  readonly #settings: Settings;
  constructor(settings: Settings, signal: AbortSignal) {
    this.#settings = settings;
    window.addEventListener(
      "keyup",
      (event) => {
        if (event.key === "Escape") {
          [...this.#open]
            .findLast(({ signal: { aborted } }) => !aborted)
            ?.close();
        }
      },
      { signal }
    );
    signal.addEventListener("abort", () => this.clear(), { once: true });
  }
  /** Take every modal away at once, without a report. */
  clear() {
    for (const modal of this.#open) {
      modal.remove();
    }
    for (const name of ["apt-vex", "apt-non-scroll"]) {
      this.#settings.root.classList.remove(name);
    }
  }
  open(options: ModalOptions) {
    const modal: Modal = new Modal(options, this.#settings, () => {
      this.#open.delete(modal);
      if (this.#open.size === 0) {
        this.#settings.root.classList.remove("vex-open");
      }
    });
    this.#open.add(modal);
    return modal;
  }
}
