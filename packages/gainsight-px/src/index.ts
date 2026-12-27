import { consentGate } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { PxArgument } from "./arguments.js";
import type { AutocaptureScope } from "./collectors.js";
import type { ValidateEngagementSecurity } from "./engagement-check.js";
import { eraseVisitor } from "./erase.js";
import type { Listener, PxEvent } from "./hub.js";
import { startPx } from "./instance.js";
import type { SessionRecorder } from "./session-recording.js";
import type { PageFacts, PxConfig } from "./settings.js";

export type { CommandObject, PxArgument } from "./arguments.js";
export type {
  CheckedEngagement,
  EngagementSecurity,
  ValidateEngagementSecurity,
} from "./engagement-check.js";
export type { AutocaptureScope } from "./collectors.js";
export type { PxFunction } from "./global.js";
export type { Listener, PxEvent } from "./hub.js";
export { installGainsightPx } from "./install.js";
export type {
  GainsightPxInstallation,
  GainsightPxInstallOptions,
} from "./install.js";
export type {
  RecordedEvent,
  RecorderOptions,
  SessionRecorder,
} from "./session-recording.js";
export type {
  IdentityTokenProvider,
  MaskUrlFunction,
  PageFacts,
  PxConfig,
  PxSetting,
} from "./settings.js";

export interface GainsightPxOptions {
  /** Report clicks, choices and submitted forms. Off by default. */
  autocapture?: AutocaptureScope;
  /** The settings that a snippet puts in `aptrinsic.c`. */
  config?: PxConfig;
  /** False sends, stores and deletes nothing until `consent(true)`. */
  consent?: boolean;
  /** The key of your product and channel, such as `AP-XXXXXXXXXXXX-2`. */
  productKey: string;
  /**
   * Records sessions when the account and `enableSessionRecording` ask for it. Pass
   * `record` of `@ownside/replay/record`. Without it nothing is recorded.
   */
  recorder?: SessionRecorder;
}

/** Create a Gainsight PX client without adding `window.aptrinsic`. */
export const createGainsightPx = ({
  autocapture = false,
  config = {},
  consent = true,
  productKey,
  recorder,
}: GainsightPxOptions) => {
  if (!productKey) {
    throw new TypeError("Expected a Gainsight PX product key");
  }
  let current: ReturnType<typeof startPx> | undefined;
  const gate = consentGate((signal) => {
    current = startPx({
      autocapture,
      config,
      product: productKey,
      recorder,
      signal,
    });
  });
  const call = (...values: PxArgument[]) => current?.call(...values);
  const client = {
    /** Run any command of `window.aptrinsic`. */
    call,
    /**
     * Start or stop PX. False also deletes what PX keeps in the browser, even after
     * `dispose()`.
     */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        current = undefined;
        eraseVisitor(config);
      }
    },
    /** Stop all work. The visitor stays known for the next visit. */
    dispose() {
      gate.dispose();
      current = undefined;
    },
    /** Send waiting events and wait for requests under way. */
    async flush() {
      await current?.px.flush();
    },
    identify: (user: Fields, account?: Fields) =>
      call("identify", user, account),
    on: (event: PxEvent, listener: Listener) =>
      call("addListener", event, listener),
    pageView: (page?: PageFacts) => call("pageView", page && { ...page }),
    reset: () => call("reset"),
    setGlobalContext: (values: Fields) => call("set", "globalContext", values),
    setUser: (user: Fields) => call("set", "user", user),
    track: (event: string, properties?: Fields) =>
      call("track", event, properties),
    /** Check engagements before you publish them. Shows nothing. */
    validateEngagementSecurity: (
      ...values: Parameters<ValidateEngagementSecurity>
    ) => current?.px.engagements.validate(...values),
  };
  if (consent) {
    gate.consent(true);
  }
  return client;
};
export type GainsightPxClient = ReturnType<typeof createGainsightPx>;
