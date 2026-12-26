import { fieldsOf, isFields, numberOf, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export interface StoreOptions {
  /** Milliseconds from now. */
  expires?: number;
  /** Keep the text readable even when cookies are compressed. */
  isPlain?: boolean;
}
/** A place for values. Writing reports whether the value fits. */
export interface Store {
  get: (key: string) => Value;
  remove: (key: string) => void;
  set: (key: string, value: Value, options?: StoreOptions) => boolean;
}

/** The same store until the signal aborts. After that it only reads and deletes. */
export const writableUntil = (signal: AbortSignal, store: Store): Store => ({
  ...store,
  set: (key, value, options) =>
    !signal.aborted && store.set(key, value, options),
});

/** Values in web storage, next to the time when they expire. */
export const localStore: Store = {
  get(key) {
    const text = localStorage.getItem(key);
    const entry = parseValue(text);
    if (!isFields(entry)) {
      return null;
    }
    const expires = numberOf(entry.expires);
    if (expires && Date.now() >= expires) {
      localStorage.removeItem(key);
      return null;
    }
    return fieldsOf(entry).value;
  },
  remove(key) {
    localStorage.removeItem(key);
  },
  set(key, value, { expires } = {}) {
    const entry = expires
      ? { expires: Date.now() + expires, value }
      : { value };
    localStorage.setItem(key, JSON.stringify(entry));
    return true;
  },
};
