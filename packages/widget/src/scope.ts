type Cleanup = () => void;

/** Collect listeners, timers and nodes so one call can remove all of them. */
export const createScope = () => {
  const cleanups = new Set<Cleanup>();
  let active = true;
  const add = (cleanup: Cleanup) => {
    if (!active) {
      cleanup();
      return () => false;
    }
    cleanups.add(cleanup);
    return () => {
      if (cleanups.delete(cleanup)) {
        cleanup();
        return true;
      }
      return false;
    };
  };
  const listen = <Name extends keyof WindowEventMap>(
    target: EventTarget,
    name: Name,
    handler: (event: WindowEventMap[Name]) => void,
    options?: AddEventListenerOptions
  ) => {
    // SAFETY: the event name selects the event type the browser dispatches.
    const listener = handler as EventListener;
    target.addEventListener(name, listener, options);
    return add(() => target.removeEventListener(name, listener, options));
  };
  const timeout = (handler: () => void, delay: number) => {
    const pending = { release: () => active };
    const timer = setTimeout(() => {
      pending.release();
      handler();
    }, delay);
    pending.release = add(() => clearTimeout(timer));
    return pending.release;
  };
  const interval = (handler: () => void, delay: number) => {
    const timer = setInterval(handler, delay);
    return add(() => clearInterval(timer));
  };
  return {
    get active() {
      return active;
    },
    add,
    dispose() {
      active = false;
      for (const cleanup of [...cleanups].toReversed()) {
        cleanups.delete(cleanup);
        try {
          cleanup();
        } catch (error) {
          // One failed cleanup must not leave the others attached.
          globalThis.reportError?.(error);
        }
      }
    },
    interval,
    listen,
    timeout,
  };
};

export type Scope = ReturnType<typeof createScope>;
