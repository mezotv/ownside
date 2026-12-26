import { later } from "@ownside/core/client";

import type { View } from "./view.js";

type Task = () => void;

/** Run a task after the current one. Unlike a timer, a message is not slowed down. */
export const nextTask = (signal: AbortSignal, task: Task) => {
  const { port1, port2 } = new MessageChannel();
  port1.addEventListener(
    "message",
    () => {
      port1.close();
      if (!signal.aborted) {
        task();
      }
    },
    { once: true }
  );
  port1.start();
  port2.postMessage(null);
};

/** Resolve after the next frame was drawn. */
const nextFrame = async (view: View, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  view.requestAnimationFrame(() => nextTask(signal, () => resolve(null)));
  await promise;
};

/** Resolve when the browser has laid out the page. */
const nextLayout = async (view: View) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const observer = new view.ResizeObserver(() => resolve(null));
  observer.observe(view.document.documentElement);
  await promise;
  observer.disconnect();
};

const hiddenDelay = 1000;

/** Run a task once, at the latest after a delay, because a hidden page draws nothing. */
const inTime = (
  signal: AbortSignal,
  delay: number,
  ready: Promise<void>,
  task: Task
) => {
  let done = false;
  const run = () => {
    if (!done && !signal.aborted) {
      done = true;
      task();
    }
  };
  const cancel = later(signal, delay, run);
  const wait = async () => {
    await ready;
    cancel();
    run();
  };
  void wait();
};

/** Run a task after the next frame. */
export const afterFrame = (view: View, signal: AbortSignal, task: Task) => {
  inTime(signal, hiddenDelay, nextFrame(view, signal), task);
};

/** Run a task when reading the layout does not force the browser to do it early. */
export const afterLayout = (view: View, signal: AbortSignal, task: Task) => {
  const wait = async () => {
    await nextFrame(view, signal);
    await nextLayout(view);
    await nextFrame(view, signal);
  };
  inTime(signal, hiddenDelay, wait(), task);
};

const longestLayout = 250;

/** Wait until the page was laid out for the first time, but not for long. */
export const firstLayout = async (view: View, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const run = () => resolve(null);
  const wait = async () => {
    await nextLayout(view);
    await nextFrame(view, signal);
  };
  signal.addEventListener("abort", run, { once: true });
  inTime(signal, longestLayout, wait(), run);
  await promise;
};

type Plan = (run: Task) => void;

/** Tasks that wait for a good moment and run together, at most for a given time. */
export class TaskQueue {
  #tasks: Task[] = [];
  #planned = false;
  readonly #budget: number;
  readonly #plan: Plan;

  constructor(plan: Plan, budget = Number.POSITIVE_INFINITY) {
    this.#plan = plan;
    this.#budget = budget;
  }

  readonly add = (task: Task) => {
    this.#tasks.push(task);
    this.#schedule();
  };

  /** Run everything now, for example because the page closes. */
  readonly flush = () => {
    this.#run(Number.POSITIVE_INFINITY);
  };

  #schedule() {
    if (!this.#planned) {
      this.#planned = true;
      this.#plan(() => {
        this.#planned = false;
        this.#run(performance.now() + this.#budget);
      });
    }
  }

  #run(end: number) {
    const tasks = this.#tasks;
    this.#tasks = [];
    while (tasks.length > 0 && performance.now() < end) {
      tasks.shift()?.();
    }
    if (tasks.length > 0) {
      this.#tasks = [...tasks, ...this.#tasks];
      this.#schedule();
    }
  }
}

const budget = 36;
const idleTimeout = 2000;

export const measureQueue = (view: View, signal: AbortSignal) =>
  new TaskQueue((run) => afterLayout(view, signal, run), budget);

/** Safari has no idle callbacks. */
export const idleQueue = (view: View, signal: AbortSignal) =>
  new TaskQueue((run) => {
    const start = () => {
      if (!signal.aborted) {
        run();
      }
    };
    if ("requestIdleCallback" in view) {
      view.requestIdleCallback(start, { timeout: idleTimeout });
    } else {
      setTimeout(start, 1);
    }
  }, budget);
