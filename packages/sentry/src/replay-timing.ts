/** Delay work until calls stop, but never longer than a limit. */
export class Debounce {
  readonly #run: () => Promise<void>;
  readonly #wait: number;
  readonly #longest: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #limit: ReturnType<typeof setTimeout> | undefined;
  #last: Promise<void> = Promise.resolve();

  constructor(run: () => Promise<void>, wait: number, longest: number) {
    this.#run = run;
    this.#wait = wait;
    this.#longest = longest && Math.max(longest, wait);
  }
  #fire() {
    this.cancel();
    this.#last = this.#run();
    return this.#last;
  }
  call() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#fire(), this.#wait);
    if (this.#longest) {
      this.#limit ??= setTimeout(() => this.#fire(), this.#longest);
    }
    return this.#last;
  }
  /** Run now instead of later. */
  flush() {
    return this.#timer === undefined && this.#limit === undefined
      ? this.#last
      : this.#fire();
  }
  cancel() {
    clearTimeout(this.#timer);
    clearTimeout(this.#limit);
    this.#timer = undefined;
    this.#limit = undefined;
  }
}

const windowSeconds = 5;
const windowLimit = 300;
/** Accept 300 events in five seconds. A burst is reported once. */
export const createThrottle = () => {
  let counts = new Map<number, number>();
  let throttled = false;
  return (): "accepted" | "skipped" | "throttled" => {
    const now = Math.floor(Date.now() / 1000);
    counts = new Map(
      [...counts].filter(([second]) => second >= now - windowSeconds)
    );
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    if (total >= windowLimit) {
      const known = throttled;
      throttled = true;
      return known ? "skipped" : "throttled";
    }
    throttled = false;
    counts.set(now, (counts.get(now) ?? 0) + 1);
    return "accepted";
  };
};
