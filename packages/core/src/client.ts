import type { installations } from "./lifecycle.js";

/**
 * Run a provider only while consent is granted. Every grant starts with a fresh
 * signal, and withdrawal aborts it, so listeners and timers cannot outlive consent.
 */
export const consentGate = (start: (signal: AbortSignal) => void) => {
  let controller: AbortController | undefined;
  let disposed = false;
  const stop = () => {
    controller?.abort();
    controller = undefined;
  };
  return {
    get active() {
      return controller !== undefined;
    },
    consent(granted: boolean) {
      if (disposed || granted === (controller !== undefined)) {
        return;
      }
      if (granted) {
        controller = new AbortController();
        start(controller.signal);
      } else {
        stop();
      }
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
};

/** Schedule work once and return a function that cancels it early. */
export const later = (signal: AbortSignal, delay: number, task: () => void) => {
  if (signal.aborted) {
    return () => {
      // Nothing was scheduled.
    };
  }
  const settled = new AbortController();
  const timer = setTimeout(() => {
    settled.abort();
    task();
  }, delay);
  const cancel = () => {
    clearTimeout(timer);
    settled.abort();
  };
  signal.addEventListener("abort", cancel, {
    once: true,
    signal: settled.signal,
  });
  return cancel;
};

/** Repeat work until the signal aborts or the returned function runs. */
export const every = (signal: AbortSignal, delay: number, task: () => void) => {
  if (signal.aborted) {
    return () => {
      // Nothing was scheduled.
    };
  }
  const timer = setInterval(task, delay);
  const cancel = () => {
    clearInterval(timer);
    signal.removeEventListener("abort", cancel);
  };
  signal.addEventListener("abort", cancel, { once: true });
  return cancel;
};

/** Replace a page global and return a function that puts the previous value back. */
export const exposeGlobal = <Host extends object, Key extends keyof Host>(
  host: Host,
  key: Key,
  value: Host[Key]
) => {
  const previous = Object.getOwnPropertyDescriptor(host, key);
  host[key] = value;
  return () => {
    // Another script may have taken over the name in the meantime.
    if (host[key] !== value) {
      return;
    }
    if (previous) {
      Object.defineProperty(host, key, previous);
    } else {
      Reflect.deleteProperty(host, key);
    }
  };
};

/** Return the current handle for a page, or create one that unregisters itself. */
export const installOnce = <
  Host extends object,
  Handle extends { dispose: () => void },
>(
  registry: ReturnType<typeof installations<Host, Handle>>,
  host: Host,
  create: () => Handle
) => {
  const current = registry.get(host);
  if (current) {
    return current;
  }
  const handle = create();
  const cleanup = handle.dispose;
  handle.dispose = () => {
    cleanup.call(handle);
    registry.release(host, handle);
  };
  registry.set(host, handle);
  return handle;
};

/** Keep track of unfinished work so that a client can offer flush(). */
export const pendingWork = () => {
  const active = new Set<Promise<void>>();
  const track = async (work: Promise<void>) => {
    active.add(work);
    try {
      await work;
    } finally {
      active.delete(work);
    }
  };
  return {
    async settled() {
      await Promise.allSettled(active);
    },
    track,
  };
};
