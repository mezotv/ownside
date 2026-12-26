import { later } from "@ownside/core/client";
import type { ConsentRecorder } from "@ownside/core/consent-record";

import { recordOf } from "./values.js";
import type { LayerValue } from "./values.js";

export type ConsentValue = "denied" | "granted";
export type ConsentStates = Record<string, ConsentValue | undefined>;

interface Signal {
  /** Ends the wait for an update, which belongs to the current default. */
  cancelWait?: () => void;
  /** The default for each region. The empty name stands for everywhere. */
  defaults: Map<string, boolean>;
  update?: boolean;
}

const statesOf = (value: LayerValue) =>
  Object.entries(recordOf(value)).filter(
    ([, state]) => state === "granted" || state === "denied"
  );

interface ConsentOptions {
  /** Shows the state to the page. */
  recorder?: ConsentRecorder;
  region?: string;
  signal: AbortSignal;
}

/** Follow Consent Mode, so that tags can wait for the signals that they require. */
export const consentStates = ({
  recorder,
  region = "",
  signal,
}: ConsentOptions) => {
  const signals = new Map<string, Signal>();
  const signalOf = (name: string) => {
    const entry: Signal = signals.get(name) ?? { defaults: new Map() };
    signals.set(name, entry);
    return entry;
  };
  // The most exact region wins, such as GB-ENG before GB.
  const places = [region, region.split("-")[0] ?? "", ""].map((place) =>
    place.toUpperCase()
  );
  const placeOf = ({ defaults }: Signal) =>
    places.find((item) => defaults.has(item));
  const show = (name: string, wait: number) => {
    const entry = signalOf(name);
    const place = placeOf(entry);
    const granted = place === undefined ? undefined : entry.defaults.get(place);
    if (!recorder || place === undefined || granted === undefined) {
      return;
    }
    entry.cancelWait?.();
    const waits = wait > 0 && entry.update === undefined;
    recorder.setDefault(name, granted, { region: place, waits });
    if (waits) {
      entry.cancelWait = later(signal, wait, () => {
        if (entry.update === undefined) {
          recorder.settle(name, true);
        }
      });
    }
  };
  return {
    /** A tag looks at the state of a signal. */
    accessed: () => recorder?.accessed(),
    /** Signals that nobody has set do not hold a tag back. */
    isGranted(name: string) {
      recorder?.accessed();
      const entry = signalOf(name);
      const place = placeOf(entry);
      return (
        entry.update ??
        (place === undefined ? undefined : entry.defaults.get(place)) ??
        true
      );
    },
    setDefaults(states: LayerValue) {
      const { region: given, wait_for_update: wait } = recordOf(states);
      const listed = (Array.isArray(given) ? given : [given ?? ""]).map(
        (place) => String(place).toUpperCase()
      );
      for (const [name, state] of statesOf(states)) {
        const entry = signalOf(name);
        for (const place of listed) {
          entry.defaults.set(place, state === "granted");
        }
        // A default for another place, or a less exact one, changes nothing here.
        if (listed.includes(placeOf(entry) ?? "none")) {
          show(name, Number(wait ?? 0));
        }
      }
    },
    update(states: LayerValue) {
      const changes = Object.fromEntries(
        statesOf(states).map(([name, state]) => [name, state === "granted"])
      );
      for (const [name, granted] of Object.entries(changes)) {
        signalOf(name).update = granted;
      }
      recorder?.update(changes);
    },
  };
};
export type ConsentTracker = ReturnType<typeof consentStates>;
