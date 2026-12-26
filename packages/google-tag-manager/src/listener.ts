import type { LayerRecord } from "./values.js";

export interface ListenerContext {
  /** Add a message to the queue of the page. It answers true when no tag ran. */
  push: (message: LayerRecord) => boolean;
  /** The data layer, which several containers may read. */
  queue: object;
  signal: AbortSignal;
  /** How many containers answer the callback of a message. */
  subscribers: () => number;
  /** When the page started, by the "gtm.start" of its data layer. */
  startedAt: () => number;
}
/** Starts to listen for one trigger, with its settings from the container. */
export type StartListener = (trigger: string, settings: LayerRecord) => void;
export type Listener = (context: ListenerContext) => StartListener;

interface Share<Trigger> {
  /** Look at the page again for a trigger that joins later. */
  joined?: () => void;
  readonly stopped: AbortController;
  readonly triggers: Trigger[];
}
/**
 * Listen on the page once for all containers on a queue, however many triggers want
 * to know. One message then reaches every container. The triggers of a container
 * leave with it, and the listener stops with the last one.
 */
export const sharedListener = <Trigger>(
  read: (trigger: string, settings: LayerRecord) => Trigger,
  attach: (
    context: ListenerContext,
    triggers: readonly Trigger[],
    share: Share<Trigger>
  ) => void
): Listener => {
  const shares = new WeakMap<object, Share<Trigger>>();
  return (context) => (id, settings) => {
    const { queue, signal } = context;
    const trigger = read(id, settings);
    const known = shares.get(queue);
    const share: Share<Trigger> = known ?? {
      stopped: new AbortController(),
      triggers: [],
    };
    const { stopped, triggers } = share;
    triggers.push(trigger);
    signal.addEventListener(
      "abort",
      () => {
        triggers.splice(triggers.indexOf(trigger), 1);
        if (triggers.length === 0) {
          shares.delete(queue);
          stopped.abort();
        }
      },
      { once: true }
    );
    if (known) {
      known.joined?.();
    } else {
      shares.set(queue, share);
      attach({ ...context, signal: stopped.signal }, triggers, share);
    }
  };
};

const usualWait = 2000;
export interface Waiting {
  checked: boolean;
  id: string;
  /** Milliseconds that the page waits for tags. 0 when it does not wait. */
  wait: number;
}
/** Read the options that links and forms share. */
export const readWaiting = (
  id: string,
  { checkValidation, waitForTags, waitForTagsTimeout }: LayerRecord
): Waiting => {
  const timeout = Number(waitForTagsTimeout);
  const usable = timeout > 0 && Number.isFinite(timeout) ? timeout : usualWait;
  return {
    checked: checkValidation === true || checkValidation === "true",
    id,
    wait: waitForTags === true || waitForTags === "true" ? usable : 0,
  };
};
/** Prevented clicks and forms reach only triggers that do not check for that. */
export const concerned = (all: readonly Waiting[], isPrevented: boolean) => {
  const triggers = all.filter(({ checked }) => !(isPrevented && checked));
  return {
    ids: triggers.map(({ id }) => id),
    wait: Math.max(0, ...triggers.map(({ wait }) => wait)),
  };
};
/** Run a task once, when every container has called back or after the timeout. */
export const onceOrAfter = (
  delay: number,
  answers: number,
  task: () => void
) => {
  let isDone = false;
  let missing = answers;
  const run = () => {
    if (!isDone) {
      isDone = true;
      task();
    }
  };
  setTimeout(run, delay);
  return () => {
    missing -= 1;
    if (missing <= 0) {
      run();
    }
  };
};
/** Fields that let a message report back when its tags are done. */
export const callbackFields = (wait: number, release?: () => void) => ({
  eventCallback() {
    release?.();
  },
  eventTimeout: wait || usualWait,
});
