import type { ConsentRecorder } from "@ownside/core/consent-record";

import { consentDigit } from "./encoding.js";
import { inEconomicArea } from "./regions.js";
import type { Place } from "./regions.js";

export const consentSignals = [
  "ad_storage",
  "analytics_storage",
  "ad_user_data",
  "ad_personalization",
] as const;
export type ConsentSignal = (typeof consentSignals)[number];
export type ConsentValue = "denied" | "granted";
export type ConsentState = Record<ConsentSignal, boolean | undefined>;

interface Entry {
  fallback?: boolean;
  region?: string;
  update?: boolean;
  waiting?: ReturnType<typeof setTimeout>;
}

export interface ConsentDefaults {
  regions?: readonly string[];
  settings: Record<string, string>;
  waitForUpdate?: number;
}

const digitOf = (value: boolean | undefined) => {
  if (value === undefined) {
    return 1;
  }
  return value ? 3 : 2;
};
/** Whether advertising data may be shared. Reported in the EEA, and wherever it is denied. */
const sharingOf = (regulated: boolean, shared: boolean) => {
  if (!shared) {
    return "-";
  }
  return regulated ? "a" : undefined;
};
const letterOf = (value: boolean | undefined) => {
  if (value === undefined) {
    return "-";
  }
  return value ? "1" : "0";
};

export type PersonalizationSetting = boolean | undefined;

// Places where a Global Privacy Control signal switches personalized advertising off.
const controlled = new Set(
  "US-CO US-CT US-MT US-NE US-NH US-TX US-MN US-NJ US-MD US-OR US-DE".split(" ")
);
interface ControlledNavigator extends Navigator {
  globalPrivacyControl?: boolean;
}
const restricts = (
  { region = "" }: Place,
  nav: ControlledNavigator = navigator
) => nav.globalPrivacyControl === true && controlled.has(region.toUpperCase());

/** Google Consent Mode: regional defaults, updates and the values that hits report. */
export const consentMode = (place: Place, recorder?: ConsentRecorder) => {
  const entries = new Map<string, Entry>();
  const listeners = new Set<(before: ConsentState) => void>();
  const waiting = new Set<() => boolean>();
  let active = false;
  let held: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const entryOf = (signal: string) => {
    const entry = entries.get(signal) ?? {};
    entries.set(signal, entry);
    return entry;
  };
  const stateOf = (signal: ConsentSignal) => {
    const entry = entries.get(signal);
    return entry?.update ?? entry?.fallback;
  };
  const snapshot = (): ConsentState => ({
    ad_personalization: stateOf("ad_personalization"),
    ad_storage: stateOf("ad_storage"),
    ad_user_data: stateOf("ad_user_data"),
    analytics_storage: stateOf("analytics_storage"),
  });
  const allowed = (...signals: ConsentSignal[]) => {
    recorder?.accessed();
    return signals.every((signal) => stateOf(signal) !== false);
  };
  const settle = () => {
    for (const attempt of waiting) {
      if (attempt()) {
        waiting.delete(attempt);
      }
    }
  };
  const expire = () => {
    timedOut = true;
    settle();
  };
  const unhold = () => {
    clearTimeout(held);
    held = undefined;
  };
  const release = (entry: Entry) => {
    clearTimeout(entry.waiting);
    delete entry.waiting;
  };

  // A default for a subdivision beats one for its country, which beats a global one.
  const rankOf = (region: string) => {
    if (region === "") {
      return 0;
    }
    if (region === place.region?.toUpperCase()) {
      return 2;
    }
    return region === place.country?.toUpperCase() ? 1 : -1;
  };
  const outranked = (region: string, current = "") =>
    rankOf(region) < rankOf(current);
  const applyDefault = (
    settings: ConsentDefaults["settings"],
    region: string,
    wait: number
  ) => {
    for (const [signal, value] of Object.entries(settings)) {
      const entry = entryOf(signal);
      if (!outranked(region, entry.region)) {
        release(entry);
        entry.fallback = value === "granted";
        entry.region = region;
        const waits = wait > 0 && entry.update === undefined;
        recorder?.setDefault(signal, entry.fallback, { region, waits });
        if (waits) {
          entry.waiting = setTimeout(() => {
            release(entry);
            recorder?.settle(signal, true);
            expire();
          }, wait);
        }
      }
    }
  };

  return {
    get active() {
      return active;
    },
    allowed,
    default({ regions, settings, waitForUpdate = 0 }: ConsentDefaults) {
      active = true;
      for (const region of regions?.length ? regions : [""]) {
        applyDefault(settings, region.toUpperCase(), waitForUpdate);
      }
      // A replaced default may have been the last one that asked to wait.
      settle();
    },
    dispose() {
      for (const entry of entries.values()) {
        release(entry);
      }
      unhold();
      waiting.clear();
      listeners.clear();
    },
    /** Hold events back until a consent framework answers, but not longer than this. */
    hold(delay: number) {
      held = setTimeout(() => {
        unhold();
        expire();
      }, delay);
    },
    /** Whether hits may ask for personalized advertising. */
    personalizes: (setting?: PersonalizationSetting) =>
      setting !== false && allowed("ad_personalization") && !restricts(place),
    /** The states as Google endpoints expect them. */
    report(personalization?: PersonalizationSetting, regulation = false) {
      const pairs = consentSignals.map((signal) => {
        const entry = entries.get(signal);
        const known =
          16 + digitOf(entry?.fallback) * 4 + digitOf(entry?.update);
        return `3${consentDigit(known)}`;
      });
      const chosen = personalization === undefined ? 1 : 2;
      const setting = personalization === false ? 3 : chosen;
      const regulated = regulation || inEconomicArea(place.country);
      const control = restricts(place) ? 8 : 0;
      return {
        dma: regulated ? "1" : "0",
        dma_cps: sharingOf(regulated, allowed("ad_user_data")),
        gcd: `1${pairs.join("")}${consentDigit(control + (active ? 4 : 0) + setting)}l1`,
        gcs:
          active || !allowed("ad_storage", "analytics_storage")
            ? `G1${letterOf(stateOf("ad_storage"))}${letterOf(stateOf("analytics_storage"))}`
            : undefined,
      };
    },
    /** The state of a signal. Undefined when the page never set it. */
    stateOf,
    /** Report each update after it has been applied. */
    subscribe(listener: (before: ConsentState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get timedOut() {
      return timedOut;
    },
    update(settings: ConsentDefaults["settings"]) {
      active = true;
      const before = snapshot();
      const changes: Record<string, boolean> = {};
      unhold();
      for (const [signal, value] of Object.entries(settings)) {
        const entry = entryOf(signal);
        release(entry);
        entry.update = value === "granted";
        changes[signal] = entry.update;
      }
      recorder?.update(changes);
      // Events that waited were never sent without consent, so they follow no change.
      for (const listener of listeners) {
        listener(before);
      }
      settle();
    },
    /** Run now, or when no signal is waiting for an update from the consent banner. */
    whenKnown(signals: readonly ConsentSignal[], task: () => void) {
      const attempt = () => {
        if (held || signals.some((signal) => entries.get(signal)?.waiting)) {
          return false;
        }
        task();
        return true;
      };
      if (!attempt()) {
        waiting.add(attempt);
      }
    },
  };
};
export type ConsentMode = ReturnType<typeof consentMode>;
