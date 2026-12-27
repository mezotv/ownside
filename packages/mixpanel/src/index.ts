import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { eraseInstance } from "./erase.js";
import { Mixpanel } from "./mixpanel.js";
import type {
  MixpanelOptions,
  RegisterOptions,
  TrackOptions,
} from "./mixpanel.js";
import type { Callback } from "./options.js";

export type { ConsentOptions } from "./consent.js";
export type { Variant } from "./flag-store.js";
export type { Group } from "./group.js";
export type {
  Mixpanel,
  MixpanelOptions,
  RegisterOptions,
  TrackOptions,
} from "./mixpanel.js";
export type {
  AutocaptureOptions,
  Callback,
  ConsentMode,
  FlagOptions,
  Hook,
  HookName,
  NetworkOptions,
  RecordingTrigger,
} from "./options.js";
export type { People } from "./people.js";
export type { MixpanelQueue } from "./queue.js";
export { installMixpanel } from "./install.js";
export type {
  MixpanelInstallation,
  MixpanelInstallOptions,
} from "./install.js";

export interface MixpanelClientOptions extends MixpanelOptions {
  /** False sends, stores and deletes nothing until `consent` is called. */
  consent?: boolean;
  /** Keep two projects apart. Defaults to `mixpanel`. */
  name?: string;
  /** The project token. */
  token: string;
}

/** Create a Mixpanel client without adding anything to `window`. */
export const createMixpanel = ({
  consent = true,
  name,
  token,
  ...options
}: MixpanelClientOptions) => {
  if (!token) {
    throw new TypeError("Expected a Mixpanel project token");
  }
  let client: Mixpanel | undefined;
  const gate = consentGate((signal) => {
    client = new Mixpanel({ signal, source: "module" }, token, options, name);
    client.finishSetup();
  });
  const handle = {
    /** Set another ID for this visitor. */
    alias: (id: string, original?: string) => client?.alias(id, original),
    /** Every method of Mixpanel, or undefined while consent is denied. */
    get client() {
      return client;
    },
    /** Start or stop Mixpanel. A refusal also deletes what it stored on earlier pages. */
    consent(granted: boolean) {
      if (!granted) {
        if (client) {
          client.forget();
        } else {
          eraseInstance(token, options, name);
        }
        client = undefined;
      }
      gate.consent(granted);
    },
    /** Stop all work. Stored properties and waiting events stay for the next visit. */
    dispose() {
      gate.dispose();
      client = undefined;
    },
    /** Send waiting events now. */
    async flush() {
      await client?.flush();
    },
    identify: (id: string) => {
      client?.identify(id);
    },
    pageview: (properties?: Fields) => {
      client?.track_pageview(properties);
    },
    register: (properties: Fields, settings?: RegisterOptions) =>
      client?.register(properties, settings),
    reset: () => client?.reset(),
    track: (
      event: string,
      properties?: Fields,
      settings?: TrackOptions,
      done?: Callback
    ) => {
      client?.track(event, properties, settings, done);
    },
  };
  if (consent) {
    gate.consent(true);
  }
  return handle;
};
export type MixpanelClient = ReturnType<typeof createMixpanel>;
