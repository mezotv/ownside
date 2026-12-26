type HistoryMethods = Pick<History, "pushState" | "replaceState">;
type Args = Parameters<History["pushState"]>;
type Listener = (args: Args, method: keyof HistoryMethods) => void;
const bind = (history: HistoryMethods) => {
  const listeners = new Set<Listener>();
  const wrap = (method: keyof HistoryMethods) => {
    const original = history[method];
    const wrapped = (...args: Args) => {
      original.apply(history, args);
      const snapshot = [...listeners];
      for (const notify of snapshot) {
        if (listeners.has(notify)) {
          try {
            notify(args, method);
          } catch (error) {
            globalThis.reportError?.(error);
          }
        }
      }
    };
    history[method] = wrapped;
    return () => {
      if (history[method] === wrapped) {
        history[method] = original;
      }
    };
  };
  const push = wrap("pushState");
  const replace = wrap("replaceState");
  return {
    listeners,
    restore() {
      push();
      replace();
    },
  };
};
const observers = new WeakMap<HistoryMethods, ReturnType<typeof bind>>();
export const observeHistory = (history: HistoryMethods, listener: Listener) => {
  const observer = observers.get(history) ?? bind(history);
  observers.set(history, observer);
  const notify: Listener = (args, method) => listener(args, method);
  observer.listeners.add(notify);
  return () => {
    if (observer.listeners.delete(notify) && !observer.listeners.size) {
      observer.restore();
      observers.delete(history);
    }
  };
};
