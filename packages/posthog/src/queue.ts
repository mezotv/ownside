import type { Transport } from "./options.js";
import type { PageRequest } from "./requests.js";
import { clamp } from "./values.js";
import type { Properties } from "./values.js";

type Send = (request: PageRequest, transport?: Transport) => void;
type Callback = NonNullable<PageRequest["callback"]>;

const listed = (data: PageRequest["data"]): Properties[] => {
  if (Array.isArray(data)) {
    return data;
  }
  return data ? [data] : [];
};

const group = (requests: readonly PageRequest[]) => {
  const batches = new Map<
    string,
    { callbacks: Callback[]; data: Properties[]; first: PageRequest }
  >();
  for (const request of requests) {
    const { batchGroup, batchKey, callback, data, url } = request;
    const key = `${batchKey || url}${batchGroup ? `:${batchGroup}` : ""}`;
    const batch = batches.get(key) ?? {
      callbacks: [],
      data: [],
      first: request,
    };
    batches.set(key, batch);
    batch.data.push(...listed(data));
    if (callback) {
      batch.callbacks.push(callback);
    }
  }
  return Array.from(
    batches.values(),
    ({ callbacks, data, first }): PageRequest => ({
      ...first,
      callback:
        callbacks.length > 0
          ? (reply, wait) => {
              for (const notify of callbacks) {
                notify(reply, wait);
              }
            }
          : undefined,
      callbackOnDrop: false,
      data,
    })
  );
};
/** Events leave before other data, because the page may stop at any moment. */
const eventsFirst = (requests: readonly PageRequest[]) => [
  ...requests.filter(({ stamp }) => stamp === "batch"),
  ...requests.filter(({ stamp }) => stamp !== "batch"),
];

/** Collect events and send them together a few seconds later. */
export class EventQueue {
  readonly #send: Send;
  readonly #delay: number;
  #waiting: PageRequest[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #paused = true;

  constructor(send: Send, delay = 3000) {
    this.#send = send;
    this.#delay = clamp(delay || 3000, 250, 5000);
  }
  add(request: PageRequest) {
    this.#waiting.push(request);
    this.#schedule();
  }
  enable() {
    this.#paused = false;
    this.#schedule();
  }
  #schedule() {
    if (
      !this.#paused &&
      this.#timer === undefined &&
      this.#waiting.length > 0
    ) {
      this.#timer = setTimeout(() => this.#release(), this.#delay);
    }
  }
  #take() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const batches = group(this.#waiting);
    this.#waiting = [];
    return batches;
  }
  #release() {
    for (const batch of this.#take()) {
      this.#send(batch);
    }
  }
  flush() {
    if (this.#paused) {
      return;
    }
    for (const batch of eventsFirst(this.#take())) {
      this.#send(batch.stamp === "batch" ? { ...batch, instant: true } : batch);
    }
  }
  unload() {
    for (const batch of eventsFirst(this.#take())) {
      this.#send({ ...batch, callback: undefined }, "sendBeacon");
    }
  }
  clear() {
    this.#take();
  }
}
