import type { PxArgument } from "./arguments.js";
import { dataOf } from "./arguments.js";
import { decisionOf, run } from "./commands.js";
import type { PxFunction } from "./global.js";
import type { PxContext, PxState } from "./px.js";
import { Px } from "./px.js";

export interface InstanceOptions extends Pick<
  PxContext,
  "autocapture" | "config" | "product" | "recorder" | "signal"
> {
  /** The live list of calls that the page makes before PX is ready. */
  queue?: () => Iterable<PxArgument>[] | undefined;
  /** Runs when the function of the page has to change. */
  onChange?: (call: PxFunction) => void;
}
const resultful = new Set(["enableEngagements", "hasLiveEngagement"]);
const preparing = new Set(["addListener", "config", "remove", "setOnce"]);
const preparingSets = new Set(["eventListener", "globalContext"]);
/** Whether a call only prepares PX, so that it still counts after a refusal. */
const isPreparing = ([name, item]: PxArgument[]) => {
  const key = String(dataOf(name));
  return (
    preparing.has(key) ||
    (key === "set" && preparingSets.has(String(dataOf(item))))
  );
};

/** Hands the calls of the page to PX, and keeps them until it is ready. */
class Line {
  readonly px: Px;
  readonly #options: InstanceOptions;
  #state: PxState = "loading";
  #waiting: PxArgument[][] = [];
  constructor(options: InstanceOptions) {
    const { onChange: _change, queue: _queue, ...context } = options;
    this.#options = options;
    this.px = new Px({
      ...context,
      onConfigured: () => this.#readQueue(),
      onState: (state) => {
        this.#state = state;
        if (state === "on") {
          this.#runWaiting();
        }
        if (!options.signal.aborted) {
          options.onChange?.(this.call);
        }
      },
    });
  }
  start() {
    this.#readQueue();
    this.px.start();
  }
  readonly call: PxFunction = (...values) => {
    const { px } = this;
    if (this.#options.signal.aborted) {
      // The page may have kept this function.
      return;
    }
    if (this.#state === "on") {
      const answer = run(px, values);
      return resultful.has(String(values[0])) ? answer : undefined;
    }
    if (this.#state === "loading") {
      this.#keep(values);
      return;
    }
    const isGranted = this.#decide(values);
    if (isGranted) {
      px.permit();
    } else if (isGranted === false) {
      px.refuse();
    }
  };
  /** In a frame, the switch of PX is a setting and no decision of the visitor. */
  #decide(values: PxArgument[]) {
    return this.px.isFramed ? undefined : decisionOf(values);
  }
  /** Keep a call until PX is ready. A refusal counts at once. */
  #keep(values: PxArgument[]) {
    const { px } = this;
    const isGranted = this.#decide(values);
    if (isGranted === false) {
      this.#waiting = this.#waiting.filter((item) => isPreparing(item));
      px.refuse();
    } else if (isGranted && px.isRefused) {
      px.permit();
    } else if (!px.isRefused || isPreparing(values)) {
      this.#waiting.push(values);
    }
  }
  /** Follow a refusal in the queue of the page before PX begins. */
  #readQueue() {
    const { onChange, queue } = this.#options;
    const calls = queue?.() ?? [];
    if (!calls.some((values) => this.#decide([...values]) === false)) {
      return;
    }
    for (const values of calls.splice(0)) {
      this.#keep([...values]);
    }
    if (this.px.isRefused) {
      // A later grant has to reach this copy.
      onChange?.(this.call);
    }
  }
  #runWaiting() {
    const { queue, signal } = this.#options;
    // A call can run code of the page that ends PX or makes another call.
    while (!signal.aborted) {
      const values = this.#waiting.shift() ?? queue?.()?.shift();
      if (!values) {
        return;
      }
      run(this.px, [...values]);
    }
  }
}

/** Start PX and return the function that takes its commands. */
export const startPx = (options: InstanceOptions) => {
  const line = new Line(options);
  const { call, px } = line;
  call.validateEngagementSecurity = px.engagements.validate;
  line.start();
  return { call, px };
};
