import type { Page } from "./page.js";
import type { Sender } from "./sender.js";

const shortest = 1000;

/** Collect small requests, such as content impressions, and send them together. */
export class RequestQueue {
  readonly #page: Page;
  readonly #sender: Sender;
  readonly #name: string;
  #interval = 2500;
  #requests: string[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  enabled = true;

  constructor(page: Page, sender: Sender, id: number) {
    this.#page = page;
    this.#sender = sender;
    this.#name = `RequestQueue${id}`;
  }

  setInterval(milliseconds: number) {
    if (milliseconds < shortest) {
      throw new RangeError(
        "Request queue interval needs to be at least 1000ms"
      );
    }
    this.#interval = milliseconds;
  }

  get #open() {
    return this.enabled && !this.#page.unloading;
  }

  readonly flush = () => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const requests = this.#requests;
    this.#requests = [];
    const [first] = requests;
    if (first && requests.length === 1) {
      this.#sender.send(first);
    } else {
      this.#sender.sendAll(requests);
    }
  };

  /** Drop what waits, because the visitor refused. */
  clear() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#requests = [];
  }

  push(request: string | undefined) {
    if (!request) {
      return;
    }
    if (!this.#open) {
      this.#sender.send(request);
      return;
    }
    this.#requests.push(request);
    clearTimeout(this.#timer);
    this.#timer = this.#page.later(this.#interval, this.flush);
    if (!this.#page.plugins.has(this.#name)) {
      this.#page.plugins.set(this.#name, { unload: this.flush });
    }
  }

  pushAll(requests: string[]) {
    if (!this.#open) {
      this.#sender.sendAll(requests);
      return;
    }
    for (const request of requests) {
      this.push(request);
    }
  }
}
