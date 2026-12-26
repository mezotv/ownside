import type { Matomo } from "./matomo.js";
import type { Tracker } from "./tracker.js";
import type { Call } from "./types.js";

type Hooks = Partial<Record<string, () => void>>;

/** Run what a page wants to do as soon as a plugin exists. */
export const runAsyncInit = (plugin: string) => {
  // SAFETY: Matomo documents these globals as functions without arguments.
  const hooks = window as Window & typeof globalThis & Hooks;
  hooks[`piwik${plugin}AsyncInit`]?.();
  hooks[`matomo${plugin}AsyncInit`]?.();
};

interface Queue {
  push: (...calls: Call[]) => void;
}
interface QueueGlobals extends Window {
  Matomo?: Matomo;
  _paq?: Call[] | Queue;
}
/** Send a call through the page's queue, which keeps it until a tracker exists. */
export const queueCall = (matomo: Matomo, call: Call) => {
  const page: QueueGlobals = window;
  if (page.Matomo !== matomo) {
    matomo.push(call);
    return;
  }
  const queue: Call[] | Queue = page._paq ?? [];
  page._paq = queue;
  queue.push(call);
};

/** The trackers that a plugin reports to. A page can choose others than the queue's. */
export class PluginTrackers {
  readonly #matomo: Matomo;
  #chosen: Tracker[] | undefined;

  constructor(matomo: Matomo) {
    this.#matomo = matomo;
  }

  get list() {
    return this.#chosen ?? this.#matomo.getAsyncTrackers();
  }

  choose(trackers: Tracker | Tracker[] | null) {
    this.#chosen = trackers === null ? undefined : [trackers].flat();
  }
}

const letters =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export const createId = (length = 6) =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (value) =>
    letters.charAt(value % letters.length)
  ).join("");

/** Matomo's own rounding, so that both ends of the range are half as likely. */
export const randomBetween = (low: number, high: number) =>
  Math.round(Math.random() * (high - low) + low);
/** Decide if something with this percentage happens. Rates below 1 have one decimal. */
export const isSampled = (rate: number) => {
  if (rate >= 100 || rate <= 0) {
    return rate > 0;
  }
  return rate >= 1
    ? rate >= randomBetween(1, 100)
    : rate * 10 >= randomBetween(1, 1000);
};
