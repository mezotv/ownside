/** Deliver named messages. One failing listener does not stop the others. */
export const createEmitter = <Messages extends object>() => {
  type Name = keyof Messages;
  type Listener<Key extends Name> = (message: Messages[Key]) => void;
  const listeners: { [Key in Name]?: Set<Listener<Key>> } = {};
  return {
    clear() {
      for (const name of Object.keys(listeners)) {
        Reflect.deleteProperty(listeners, name);
      }
    },
    emit<Key extends Name>(name: Key, message: Messages[Key]) {
      const current = [...(listeners[name] ?? [])];
      for (const listener of current) {
        try {
          listener(message);
        } catch (error) {
          globalThis.reportError?.(error);
        }
      }
    },
    on<Key extends Name>(name: Key, listener: Listener<Key>) {
      const registered = listeners[name] ?? new Set();
      listeners[name] = registered;
      registered.add(listener);
      return () => {
        registered.delete(listener);
      };
    },
  };
};
