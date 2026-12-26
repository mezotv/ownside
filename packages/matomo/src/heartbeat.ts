import type { Page } from "./page.js";
import type { Sender } from "./sender.js";

/** Send a ping when the visitor leaves a page that was in view for long enough. */
export class Heartbeat {
  readonly #page: Page;
  readonly #ping: () => void;
  readonly #sender: Sender;
  #controller: AbortController | undefined;
  #delay = 0;
  #focused: number | undefined;

  constructor(page: Page, sender: Sender, ping: () => void) {
    this.#page = page;
    this.#sender = sender;
    this.#ping = ping;
  }

  readonly #leave = () => {
    const now = Date.now();
    if (this.#focused && now - this.#focused <= this.#delay) {
      return;
    }
    const last = this.#sender.lastRequest;
    if (last !== undefined && last + this.#delay <= now) {
      this.#ping();
    }
  };

  start() {
    if (this.#controller || !this.#delay || this.#page.signal.aborted) {
      return;
    }
    const controller = new AbortController();
    this.#controller = controller;
    const signal = AbortSignal.any([controller.signal, this.#page.signal]);
    const focus = () => {
      this.#focused = Date.now();
    };
    window.addEventListener("focus", focus, { signal });
    window.addEventListener("blur", this.#leave, { signal });
    window.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.#leave();
        } else {
          focus();
        }
      },
      { signal }
    );
    const id = this.#page.count("heartbeat") + 1;
    this.#page.plugins.set(`HeartBeat${id}`, {
      unload: () => {
        if (!signal.aborted) {
          this.#leave();
        }
      },
    });
  }

  enable(seconds: number) {
    this.#delay = Math.max(seconds || 15, 5) * 1000;
    if (this.#sender.lastRequest !== undefined) {
      this.start();
    }
  }

  disable() {
    this.#controller?.abort();
    this.#controller = undefined;
    this.#delay = 0;
  }
}
