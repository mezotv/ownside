import { fieldsOf, isFlag } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { SiteStorage } from "./storage.js";
import { queryValue } from "./urls.js";

interface Options {
  enabled: boolean;
  /** Whether an earlier visit left a visitor id. */
  known: boolean;
  signal: AbortSignal;
  state: Fields;
  storage: () => SiteStorage;
}
const withoutConsent = "noactiveconsent";

/** Follow `DY.userActiveConsent` when the section uses active consent mode. */
export const createActiveConsent = ({
  enabled,
  known,
  signal,
  state,
  storage,
}: Options) => {
  const initial = fieldsOf(state.userActiveConsent).accepted;
  let accepted = isFlag(initial) ? initial : undefined;
  let forced = false;
  let waiting: (() => void)[] = [];
  const listeners = new Set<(granted: boolean) => void>();
  const isOptedOut = () =>
    signal.aborted || forced || (enabled && !(accepted ?? known));

  const release = () => {
    const tasks = waiting;
    waiting = [];
    for (const task of tasks) {
      // An earlier task can withdraw consent.
      if (signal.aborted) {
        return;
      }
      task();
    }
  };
  const update = (value: Value) => {
    if (signal.aborted || !(enabled && isFlag(value)) || value === accepted) {
      return false;
    }
    if (value) {
      accepted = value;
      storage().restoreFootprint();
      release();
    } else {
      storage().clearFootprint();
      accepted = value;
    }
    for (const listener of listeners) {
      listener(value);
    }
    return true;
  };

  /** Notice both `DY.userActiveConsent = {...}` and `.accepted = ...`. */
  const observe = (settings: Fields) => {
    let current = settings.accepted;
    Object.defineProperty(settings, "accepted", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set(value: Value) {
        current = value;
        update(value);
      },
    });
    return settings;
  };
  const watch = () => {
    let settings = observe(fieldsOf(state.userActiveConsent));
    Object.defineProperty(state, "userActiveConsent", {
      configurable: true,
      enumerable: true,
      get: () => settings,
      set(value: Value) {
        settings = observe(fieldsOf(value));
        update(settings.accepted);
      },
    });
    signal.addEventListener("abort", () => {
      const last = { ...settings };
      Reflect.deleteProperty(state, "userActiveConsent");
      if (last.accepted !== undefined) {
        state.userActiveConsent = last;
      }
      waiting = [];
      listeners.clear();
    });
  };

  return {
    /** Whether a preview pretends that the visitor did not agree. */
    isForced: () => forced,
    isOptedOut,
    onChange: (listener: (granted: boolean) => void) => {
      listeners.add(listener);
    },
    start() {
      const mode = queryValue("dyPreviewMode");
      if (mode === withoutConsent) {
        storage().write("_dy_preview_mode", mode);
      }
      forced = storage().read("_dy_preview_mode") === withoutConsent;
      if (isOptedOut()) {
        storage().clearFootprint();
      }
      watch();
    },
    /** Take a choice that a page did not put in `DY`. Returns whether it changed. */
    update,
    /** Run work now, or once the visitor agrees. Never after the tag stopped. */
    whenAllowed(task: () => void) {
      if (signal.aborted) {
        return;
      }
      if (isOptedOut()) {
        waiting.push(task);
      } else {
        task();
      }
    },
  };
};
export type ActiveConsent = ReturnType<typeof createActiveConsent>;
