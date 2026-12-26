import { pause } from "@ownside/core/async";

import { vectorApi } from "./api.js";
import { vectorConsent } from "./consent.js";
import type { ConsentHost } from "./consent.js";
import { recentSubmissions } from "./forms.js";
import type { JsonObject } from "./json.js";
import { text } from "./json.js";
import { liveIntent } from "./liveintent.js";
import type { LiveIntentClient } from "./liveintent.js";

const retryDelay = 500;

export interface SessionSettings {
  /** Send first-party copies of other vendors' visitor IDs to the identity graph. */
  partnerIds: boolean;
  /** Open LiveIntent's partner sync page in a hidden frame. */
  partnerSync: boolean;
}

/** Everything that runs between one consent grant and its withdrawal. */
export const openSession = (
  signal: AbortSignal,
  host: ConsentHost,
  settings: SessionSettings,
  onIdentity: (client: LiveIntentClient) => void,
  onWithdrawn: () => void
) => {
  let identity: LiveIntentClient | undefined;
  const api = vectorApi(signal);
  let address: JsonObject | undefined;
  let resolution: Promise<JsonObject> | undefined;
  const startIdentity = () => {
    if (!identity) {
      identity = liveIntent(signal, settings);
      onIdentity(identity);
    }
    return identity;
  };
  const resolveOnce = () => {
    const { promise, reject, resolve } = Promise.withResolvers<JsonObject>();
    startIdentity().resolve(resolve, reject, { resolve: ["sha2"] });
    return promise;
  };
  const resolveTwice = async () => {
    const first = await resolveOnce();
    if (first.sha2) {
      return first;
    }
    await pause(signal, retryDelay);
    return await resolveOnce();
  };
  return {
    api,
    consent: vectorConsent(signal, host, onWithdrawn),
    get identityStarted() {
      return identity !== undefined;
    },
    /** The visitor's country and IP address. A failed lookup counts as unknown. */
    async readAddress() {
      if (address) {
        return address;
      }
      try {
        address = await api.ipInfo();
        return address;
      } catch {
        signal.throwIfAborted();
        return {};
      }
    },
    recent: recentSubmissions(),
    /** The visitor's hashed email from the identity graph. One lookup serves the page. */
    async resolveEmail() {
      resolution ??= resolveTwice();
      try {
        const result = await resolution;
        return text(result.sha2);
      } catch (error) {
        resolution = undefined;
        throw error;
      }
    },
    signal,
    startIdentity,
  };
};
export type Session = ReturnType<typeof openSession>;
