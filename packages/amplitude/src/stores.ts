import { parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

/** Keeps values between pages. */
export interface Store {
  get: (key: string) => Promise<Value>;
  getRaw: (key: string) => Promise<string | undefined>;
  isEnabled: () => Promise<boolean>;
  remove: (key: string) => Promise<void>;
  reset: () => Promise<void>;
  set: (key: string, value: Value) => Promise<void>;
}
type Area = "localStorage" | "sessionStorage";
const testKey = "AMP_TEST";
const maximumEvents = 1000;

/** Values that end with the page. */
export const memoryStore = (): Store => {
  const values = new Map<string, Value>();
  return {
    get: async (key) => await values.get(key),
    async getRaw(key) {
      const value = await values.get(key);
      return value ? JSON.stringify(value) : undefined;
    },
    isEnabled: () => Promise.resolve(true),
    async remove(key) {
      await values.delete(key);
    },
    async reset() {
      await values.clear();
    },
    async set(key, value) {
      await values.set(key, value);
    },
  };
};

/** Values in web storage. `onOverflow` receives the number of events that did not fit. */
export const webStore = (
  area: Area,
  onOverflow?: (count: number) => void
): Store => {
  // The browser can refuse access to the property itself.
  const access = <Outcome>(work: (storage: Storage) => Outcome) => {
    try {
      return work(globalThis[area]);
    } catch {
      return null;
    }
  };
  const read = (key: string) =>
    access((storage) => storage.getItem(key)) ?? undefined;
  const write = (key: string, value: Value) =>
    access((storage) => {
      storage.setItem(key, JSON.stringify(value));
      return true;
    }) ?? false;
  const erase = (key: string) => access((storage) => storage.removeItem(key));
  return {
    get: (key) => Promise.resolve(parseValue(read(key)) ?? undefined),
    getRaw: (key) => Promise.resolve(read(key)),
    isEnabled() {
      const isWritable = write(testKey, "1") && read(testKey) === '"1"';
      erase(testKey);
      return Promise.resolve(isWritable);
    },
    remove(key) {
      erase(key);
      return Promise.resolve();
    },
    reset() {
      access((storage) => storage.clear());
      return Promise.resolve();
    },
    set(key, value) {
      if (Array.isArray(value) && value.length > maximumEvents) {
        write(key, value.slice(0, maximumEvents));
        onOverflow?.(value.length - maximumEvents);
      } else {
        write(key, value);
      }
      return Promise.resolve();
    },
  };
};
