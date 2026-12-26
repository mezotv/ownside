/**
 * Subscribers of one kind of event. Each name subscribes once, and a new subscriber
 * first receives everything that already happened.
 */
export const createCallbacks = <Entry extends unknown[]>(
  names: Set<string | undefined>
) => {
  const listeners: ((...entry: Entry) => void)[] = [];
  const history: Entry[] = [];
  return {
    notify(...entry: Entry) {
      history.push(entry);
      for (const listener of listeners) {
        listener(...entry);
      }
    },
    register(listener: (...entry: Entry) => void, name?: string) {
      if (names.has(name)) {
        return;
      }
      names.add(name);
      listeners.push(listener);
      const missed = [...history];
      for (const entry of missed) {
        listener(...entry);
      }
    },
  };
};
