import { readStorage, writeStorage } from "@ownside/core/storage";

export interface Store {
  clear: () => void;
  read: (key: string) => string | null;
  write: (key: string, value: string) => void;
}

/** Browser storage that stays as it is once consent ends. */
export const pageStore = (
  area: "localStorage" | "sessionStorage",
  namespace: string,
  signal: AbortSignal
): Store => {
  const prefix = `com.adobe.alloy.${namespace}`;
  return {
    clear() {
      if (signal.aborted) {
        return;
      }
      try {
        for (const key of Object.keys(globalThis[area])) {
          if (key.startsWith(prefix)) {
            globalThis[area].removeItem(key);
          }
        }
      } catch {
        // The browser can deny access to storage.
      }
    },
    read: (key) => readStorage(area, prefix + key),
    write(key, value) {
      if (!signal.aborted) {
        writeStorage(area, prefix + key, value);
      }
    },
  };
};

export const memoryStore = (): Store => {
  const entries = new Map<string, string>();
  return {
    clear: () => entries.clear(),
    read: (key) => entries.get(key) ?? null,
    write: (key, value) => entries.set(key, value),
  };
};
