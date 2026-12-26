import { consentGate } from "@ownside/core/client";
import { parseFields } from "@ownside/core/values";

import { HISTORY_DATABASE, PUSH_DATABASE } from "./database.js";
import { CAMPAIGN_PREFIX, NAMES } from "./names.js";

/** These record a refusal, so a denial must not delete them. */
const refusals = new Set<string>([NAMES.optOut, NAMES.disableSentinel]);

/** Insider wraps what it stores. Other scripts can use a name such as "userLocation" too. */
const isInsiders = (name: string, text: string | null) => {
  if (refusals.has(name)) {
    return false;
  }
  const wrapped = parseFields(text ?? "");
  return (
    name.startsWith("ins-") ||
    name.startsWith(CAMPAIGN_PREFIX) ||
    (wrapped?.data !== undefined && "_expires" in wrapped)
  );
};
const clear = (area: Storage) => {
  const names = Array.from({ length: area.length }, (_, index) =>
    area.key(index)
  );
  for (const name of names) {
    if (name !== null && isInsiders(name, area.getItem(name))) {
      area.removeItem(name);
    }
  }
};
/** Delete what earlier visits left in this browser for this site. */
const forget = () => {
  for (const task of [
    () => clear(localStorage),
    () => clear(sessionStorage),
    () => indexedDB.deleteDatabase(HISTORY_DATABASE.name),
    () => indexedDB.deleteDatabase(PUSH_DATABASE.name),
  ]) {
    try {
      task();
    } catch {
      // Storage can be blocked.
    }
  }
};

/** Run while there is consent. Each denial deletes the stored data, also without a grant before it. */
export const forgetfulGate = (start: (signal: AbortSignal) => void) => {
  const gate = consentGate(start);
  return {
    get active() {
      return gate.active;
    },
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        forget();
      }
    },
    dispose: gate.dispose,
  };
};
