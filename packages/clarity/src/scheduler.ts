import { Metric } from "./codes.js";
import type { Tally } from "./tally.js";

/** Work that can stop between steps to keep the page responsive. */
export type Steps = Generator<undefined, void>;
interface Job {
  finish?: () => void;
  key: () => void;
  steps?: () => Steps;
  /** Work that the next job waits for. */
  wait?: () => Promise<void> | void;
  work?: () => void;
}

const turn = 30;
const patience = 5000;

/** Wait until the browser is idle and return the time it offers. */
const idle = () => {
  const { promise, resolve } = Promise.withResolvers<number>();
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(
      (deadline) => resolve(deadline.timeRemaining()),
      { timeout: patience }
    );
  } else {
    setTimeout(resolve, 0, turn);
  }
  return promise;
};

/** Run recording work in order, in short turns, one task at a time. */
export const createScheduler = (
  signal: AbortSignal,
  tally: Tally,
  onError: (error: Error) => void
) => {
  const jobs: Job[] = [];
  let busy = false;
  let paused: PromiseWithResolvers<true> | undefined;

  const drive = async (steps: Steps, allowance = turn, turns = 0) => {
    const start = performance.now();
    let done = false;
    while (!done && !signal.aborted && performance.now() - start <= allowance) {
      done = steps.next().done === true;
    }
    if (signal.aborted) {
      return;
    }
    const elapsed = performance.now() - start;
    tally.add(Metric.LayoutCost, elapsed);
    tally.count(Metric.Tasks);
    if (turns) {
      tally.add(Metric.ThreadBlocked, elapsed);
    }
    if (!done) {
      await paused?.promise;
      await drive(steps, (await idle()) || turn, turns + 1);
    }
  };

  const advance = async () => {
    const job = paused ? undefined : jobs.shift();
    if (!job || signal.aborted) {
      return;
    }
    busy = true;
    try {
      job.work?.();
      if (job.wait) {
        await job.wait();
      }
      if (job.steps) {
        await drive(job.steps());
      }
      if (!signal.aborted) {
        job.finish?.();
      }
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
    busy = false;
    await advance();
  };
  const enqueue = (job: Job, urgent: boolean) => {
    if (signal.aborted || jobs.some(({ key }) => key === job.key)) {
      return;
    }
    if (urgent) {
      jobs.unshift(job);
    } else {
      jobs.push(job);
    }
    if (!busy) {
      advance();
    }
  };

  return {
    pause() {
      paused ??= Promise.withResolvers<true>();
    },
    resume() {
      paused?.resolve(true);
      paused = undefined;
      if (!busy) {
        advance();
      }
    },
    /** Queue long work ahead of the rest unless the same task is waiting. */
    run(steps: () => Steps, finish: () => void) {
      enqueue({ finish, key: steps, steps }, true);
    },
    /** Run a page's own work in turn. The result settles when it is done. */
    async schedule(work: () => Promise<void> | void, urgent: boolean) {
      if (jobs.some(({ key }) => key === work)) {
        return;
      }
      const { promise, resolve } = Promise.withResolvers<null>();
      enqueue({ finish: () => resolve(null), key: work, wait: work }, urgent);
      await promise;
    },
    /** Queue short work unless the same function is waiting. */
    soon(work: () => void) {
      enqueue({ key: work, work }, false);
    },
  };
};
export type Scheduler = ReturnType<typeof createScheduler>;
