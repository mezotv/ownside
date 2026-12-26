/** Remember when the visitor last did something. It outlives single page views. */
export class Activity {
  #last = Date.now();

  get last() {
    return this.#last;
  }

  get idle() {
    return Math.floor(Date.now() - this.#last);
  }

  note() {
    this.#last = Date.now();
  }
}
