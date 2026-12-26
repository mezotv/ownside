import type { AdrollGlobals } from "./types.js";

/**
 * The pixel's page globals. The typed client passes an empty object, so it neither
 * reads nor writes the page's globals. `restore` puts the original values back.
 */
export const pageState = (globals: AdrollGlobals) => {
  const saved = new Map<keyof AdrollGlobals, () => void>();
  const remember = <Key extends keyof AdrollGlobals>(name: Key) => {
    if (saved.has(name)) {
      return;
    }
    const known = Object.hasOwn(globals, name);
    const previous = globals[name];
    saved.set(name, () => {
      if (known) {
        globals[name] = previous;
      } else {
        Reflect.deleteProperty(globals, name);
      }
    });
  };
  return {
    clear(name: keyof AdrollGlobals) {
      Reflect.deleteProperty(globals, name);
    },
    globals,
    restore() {
      for (const undo of saved.values()) {
        undo();
      }
      saved.clear();
    },
    set<Key extends keyof AdrollGlobals>(name: Key, value: AdrollGlobals[Key]) {
      remember(name);
      globals[name] = value;
    },
  };
};
export type PageState = ReturnType<typeof pageState>;
