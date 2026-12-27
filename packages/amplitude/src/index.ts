import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { Amplitude } from "./amplitude.js";
import type { AmplitudeEvent, EventOptions } from "./events.js";
import { forgetStored } from "./forget.js";
import type { Identify } from "./identify.js";
import type { AmplitudeOptions } from "./options.js";

export type { Amplitude } from "./amplitude.js";
export type {
  AmplitudeEvent,
  EventOptions,
  Pending,
  Result,
} from "./events.js";
export { Identify } from "./identify.js";
export { installAmplitude } from "./install.js";
export type {
  AmplitudeInstallation,
  AmplitudeInstallOptions,
} from "./install.js";
export type { AmplitudeGlobal, AmplitudeQueue } from "./global.js";
export { LogLevel } from "./logger.js";
export type { Logger } from "./logger.js";
export type * from "./options.js";
export type {
  DestinationPlugin,
  EventPlugin,
  IdentityChange,
  Plugin,
} from "./plugin.js";
export { Revenue } from "./revenue.js";
export type { Store } from "./stores.js";
export type {
  Transport,
  TransportOptions,
  TransportType,
} from "./transport.js";
export { trackVideo } from "./video.js";
export type { EmbeddedPlayer, VideoOptions } from "./video.js";

export interface AmplitudeClientOptions extends AmplitudeOptions {
  apiKey: string;
  /** False means that the visitor has not agreed yet. Nothing is sent, stored or deleted. */
  consent?: boolean;
}

/** Create an Amplitude client without adding anything to `window.amplitude`. */
export const createAmplitude = ({
  apiKey,
  consent = true,
  diagnosticsSampleRate = 0,
  fetchRemoteConfig = false,
  ...options
}: AmplitudeClientOptions) => {
  if (!apiKey) {
    throw new TypeError("Expected an Amplitude API key");
  }
  let client: Amplitude | undefined;
  const gate = consentGate((signal) => {
    client = new Amplitude(signal);
    client._setDiagnosticsSampleRate(diagnosticsSampleRate);
    client.init(apiKey, { ...options, fetchRemoteConfig });
  });
  const handle = {
    /** Every method of Amplitude's SDK, or undefined while consent is denied. */
    get client() {
      return client;
    },
    /** Start or stop Amplitude. Withdrawal deletes what it stored, also on earlier pages. */
    consent(granted: boolean) {
      if (!granted) {
        if (client) {
          client.forget();
        } else {
          forgetStored(apiKey, options);
        }
        client = undefined;
      }
      gate.consent(granted);
    },
    /** Stop all work. The visitor and waiting events stay for the next visit. */
    dispose() {
      gate.dispose();
      client = undefined;
    },
    /** Send waiting events now. */
    async flush() {
      await client?.flush().promise;
    },
    identify(changes: Identify, settings?: EventOptions) {
      client?.identify(changes, settings);
    },
    reset: () => client?.reset(),
    setUserId: (id: string | undefined) => client?.setUserId(id),
    track(
      event: string | AmplitudeEvent,
      properties?: Fields,
      settings?: EventOptions
    ) {
      client?.track(event, properties, settings);
    },
  };
  gate.consent(consent);
  return handle;
};
export type AmplitudeClient = ReturnType<typeof createAmplitude>;
