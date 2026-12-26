import type { ConsentStates } from "./consent.js";
import type { ContainerCommands } from "./google-tags.js";
import {
  callSafely,
  googleParameters,
  googleValue,
  isRecord,
  isString,
  recordOf,
} from "./values.js";
import type { GoogleParameters, LayerValue } from "./values.js";

/** What runs Google's own tags. `createGtag()` from `@ownside/gtag` fits. */
export interface GoogleClient {
  config: (id: string, parameters?: GoogleParameters) => void;
  consent?: (granted: boolean) => void;
  consentDefault?: (
    states: ConsentStates,
    options?: { region?: readonly string[]; waitForUpdate?: number }
  ) => void;
  consentUpdate?: (states: ConsentStates) => void;
  event: (name: string, parameters?: GoogleParameters) => void;
  flush?: () => Promise<void>;
  get?: (
    id: string,
    name: string,
    receive: (value?: number | string) => void
  ) => void;
  set?: (parameters: GoogleParameters) => void;
  /** Commands for the tags of one container, by its numeric ID. */
  tagManager: (containerId: string) => ContainerCommands;
}

const statesOf = (value: LayerValue): ConsentStates =>
  Object.fromEntries(
    Object.entries(recordOf(value)).flatMap(([name, state]) =>
      state === "granted" || state === "denied" ? [[name, state]] : []
    )
  );
const sendConsent = (
  google: GoogleClient,
  kind: LayerValue,
  settings: LayerValue
) => {
  const states = statesOf(settings);
  if (kind === "update") {
    google.consentUpdate?.(states);
    return;
  }
  const { region, wait_for_update: wait } = recordOf(settings);
  const regions = (Array.isArray(region) ? region : [region]).filter(isString);
  google.consentDefault?.(states, {
    ...(regions.length > 0 && { region: regions }),
    ...(wait !== undefined && { waitForUpdate: Number(wait) }),
  });
};

/** Pass a `gtag()` command of the page on to Google's tags. */
const sendCommand = (
  google: GoogleClient,
  [name, first, second, third]: readonly LayerValue[]
) => {
  const parameters = googleParameters(recordOf(second));
  switch (name) {
    case "config": {
      google.config(String(first), parameters);
      break;
    }
    case "consent": {
      sendConsent(google, first, second);
      break;
    }
    case "event": {
      const { event_callback: callback } = recordOf(second);
      google.event(String(first), {
        ...parameters,
        // The container calls back by itself, with its ID.
        ...(callback !== undefined && {
          event_callback: (id?: LayerValue) => {
            if (id !== undefined) {
              callSafely(callback, id);
            }
          },
        }),
      });
      break;
    }
    case "get": {
      google.get?.(String(first), String(second), (value) =>
        callSafely(third, value)
      );
      break;
    }
    case "set": {
      google.set?.(
        isRecord(first)
          ? googleParameters(first)
          : Object.fromEntries([[String(first), googleValue(second)]])
      );
      break;
    }
    default: {
      break;
    }
  }
};

interface Delivery {
  /** How often the client has received the command. */
  count: number;
  /** How often each container has seen it. */
  readonly seen: Map<symbol, number>;
}
interface Share {
  /** The containers that may run now. */
  readonly active: Set<symbol>;
  /** Every container on a queue sees each command, as often as the page adds it. */
  readonly deliveries: WeakMap<Iterable<LayerValue>, Delivery>;
}
const shares = new WeakMap<GoogleClient, Share>();
/** Give a container its part of a Google client, which others may use too. */
export const shareGoogle = (google: GoogleClient) => {
  const share: Share = shares.get(google) ?? {
    active: new Set(),
    deliveries: new WeakMap(),
  };
  shares.set(google, share);
  const { active, deliveries } = share;
  const holder = Symbol("container");
  return {
    /** Pass a command on, unless the container stands still while others run. */
    send(entry: Iterable<LayerValue>, values: readonly LayerValue[]) {
      const isOwn = active.size === 0 || active.has(holder);
      const delivery = deliveries.get(entry) ?? { count: 0, seen: new Map() };
      deliveries.set(entry, delivery);
      const times = (delivery.seen.get(holder) ?? 0) + 1;
      delivery.seen.set(holder, times);
      if (times <= delivery.count || (!isOwn && values[0] !== "consent")) {
        return;
      }
      delivery.count = times;
      sendCommand(google, values);
    },
    start() {
      active.add(holder);
      google.consent?.(true);
    },
    /** The client stops with the last container that uses it. */
    stop() {
      if (active.delete(holder) && active.size === 0) {
        google.consent?.(false);
      }
    },
  };
};
