import type { Config } from "./options.js";

export interface ScrollExtent {
  contentHeight: number;
  lastContent: number;
  lastScroll: number;
  maxContent: number;
  maxScroll: number;
  scrollHeight: number;
}

/** Measure how far the visitor scrolled since the last page view. */
export class ScrollTracker {
  readonly #config: () => Config;
  readonly #signal: AbortSignal;
  #extent: ScrollExtent | undefined;
  #restart = false;
  #observer: ResizeObserver | undefined;
  #observed: Element | undefined;

  constructor(config: () => Config, signal: AbortSignal) {
    this.#config = config;
    this.#signal = signal;
    signal.addEventListener("abort", () => this.#observer?.disconnect(), {
      once: true,
    });
  }

  start() {
    const options = { capture: true, signal: this.#signal };
    const update = () => this.#update();
    window.addEventListener("scroll", update, options);
    window.addEventListener("scrollend", update, options);
    window.addEventListener("resize", update, { signal: this.#signal });
  }

  root() {
    const { scroll_root_selector: selector } = this.#config();
    if (!selector) {
      return document.documentElement;
    }
    const selectors = Array.isArray(selector) ? selector : [selector];
    return selectors
      .map((item) => document.querySelector(item))
      .find((element) => element !== null);
  }
  position() {
    if (this.#config().scroll_root_selector) {
      const root = this.root();
      return { left: root?.scrollLeft ?? 0, top: root?.scrollTop ?? 0 };
    }
    return { left: window.scrollX, top: window.scrollY };
  }

  get extent() {
    return this.#extent;
  }
  /** Forget the previous page. Its scroll position may linger until the content changes. */
  reset() {
    this.#extent = undefined;
    this.#restart = true;
    setTimeout(() => {
      if (!this.#signal.aborted) {
        this.#measure();
        this.#watchContent();
      }
    }, 0);
  }

  #watchContent() {
    const root = this.root();
    if (this.#config().disable_scroll_properties || !root) {
      return;
    }
    this.#observer ??= new ResizeObserver(() => this.#onResize());
    this.#observer.disconnect();
    this.#observer.observe(root);
    this.#observed = root;
    if (!this.#config().scroll_root_selector && document.body) {
      this.#observer.observe(document.body);
    }
  }
  #onResize() {
    const root = this.root();
    if (!root) {
      return;
    }
    if (root !== this.#observed) {
      this.#watchContent();
    }
    if (this.#extent && root.scrollHeight !== this.#extent.contentHeight) {
      this.#update();
    }
  }
  #update() {
    if (this.#restart) {
      const root = this.root();
      if (!root) {
        return;
      }
      this.#restart = false;
      if (root.scrollHeight !== this.#extent?.contentHeight) {
        this.#extent = undefined;
      }
    }
    this.#measure();
  }
  #measure() {
    const root = this.root();
    const { top } = this.position();
    const visible = root?.clientHeight ?? 0;
    const height = root?.scrollHeight ?? 0;
    const bottom = top + visible;
    const previous = this.#extent;
    this.#extent = {
      contentHeight: Math.max(height, previous?.contentHeight ?? 0),
      lastContent: bottom,
      lastScroll: Math.ceil(top),
      maxContent: Math.max(bottom, previous?.maxContent ?? 0),
      maxScroll: Math.max(top, previous?.maxScroll ?? 0),
      scrollHeight: Math.max(height - visible, previous?.scrollHeight ?? 0, 0),
    };
  }
}
