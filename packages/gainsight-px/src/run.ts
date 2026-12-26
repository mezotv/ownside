/** The time between a grant and a refusal. One copy of PX can have several. */
export class Run {
  #controller = new AbortController();
  readonly #life: AbortSignal;
  constructor(life: AbortSignal) {
    this.#life = life;
    life.addEventListener("abort", () => this.end(), { once: true });
  }
  /** Work that waits keeps this signal, because a new grant brings another. */
  get signal() {
    return this.#controller.signal;
  }
  end() {
    this.#controller.abort();
  }
  renew() {
    if (!this.#life.aborted) {
      this.#controller = new AbortController();
    }
  }
}
