/** Tell parts of the client about each other's work, in the order they subscribed. */
export const createHub = <
  Topics extends { [Name in keyof Topics]: Topics[Name] },
>(
  report: (error: Error) => void
) => {
  // A listener that answers false cancels the event.
  type Listener<Name extends keyof Topics> =
    | ((event: Topics[Name]) => boolean)
    | ((event: Topics[Name]) => void);
  const listeners: { [Name in keyof Topics]?: Listener<Name>[] } = {};
  const off = <Name extends keyof Topics>(
    name: Name,
    listener: Listener<Name>
  ) => {
    listeners[name] = listeners[name]?.filter((item) => item !== listener);
  };
  const on = <Name extends keyof Topics>(
    name: Name,
    listener: Listener<Name>
  ) => {
    const current = listeners[name] ?? [];
    if (!current.includes(listener)) {
      listeners[name] = [...current, listener];
    }
    return () => off(name, listener);
  };
  return {
    clear() {
      for (const name in listeners) {
        if (Object.hasOwn(listeners, name)) {
          listeners[name] = [];
        }
      }
    },
    off,
    on,
    once<Name extends keyof Topics>(name: Name, listener: Listener<Name>) {
      const stop = on(name, (event) => {
        stop();
        return listener(event);
      });
      return stop;
    },
    /** Run every listener. The answer is false when one of them refused the event. */
    trigger<Name extends keyof Topics>(name: Name, event: Topics[Name]) {
      let accepted = true;
      for (const listener of listeners[name] ?? []) {
        try {
          accepted = listener(event) !== false && accepted;
        } catch (error) {
          report(error instanceof Error ? error : new Error(String(error)));
        }
      }
      return accepted;
    },
  };
};
