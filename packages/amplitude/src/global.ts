import type { Amplitude } from "./amplitude.js";
import { defaultPrefix } from "./element-data.js";
import { defaultActionClicks, defaultSelectors } from "./element-rules.js";
import { SpecialEventType } from "./events.js";
import { IdentifyOperation } from "./identify.js";
import type { Identify } from "./identify.js";
import { LogLevel } from "./logger.js";
import type {
  AmplitudeMethods,
  QueueEntry,
  Receiver,
  Recorder,
} from "./queue.js";
import { RevenueProperty } from "./revenue.js";
import type { Revenue } from "./revenue.js";
import type { trackVideo } from "./video.js";

/** The constants of `amplitude.Types`. */
export const types = Object.freeze({
  DEFAULT_ACTION_CLICK_ALLOWLIST: defaultActionClicks,
  DEFAULT_CSS_SELECTOR_ALLOWLIST: defaultSelectors,
  DEFAULT_DATA_ATTRIBUTE_PREFIX: defaultPrefix,
  EXCLUDE_INTERNAL_REFERRERS_CONDITIONS: Object.freeze({
    always: "always",
    ifEmptyCampaign: "ifEmptyCampaign",
  }),
  IdentifyOperation,
  LogLevel,
  OfflineDisabled: null,
  RevenueProperty,
  ServerZone: Object.freeze({ EU: "EU", STAGING: "STAGING", US: "US" }),
  SpecialEventType,
});

/** `window.amplitude` as the snippet leaves it. */
export interface AmplitudeQueue extends Recorder {
  _iq?: Record<string, Recorder & Partial<AmplitudeMethods>>;
  invoked?: boolean;
}
export interface AmplitudeGlobal extends AmplitudeMethods {
  AmplitudeBrowser: typeof Amplitude;
  Identify: typeof Identify;
  Revenue: typeof Revenue;
  Types: typeof types;
  createInstance: (name?: string) => AmplitudeMethods;
  runQueuedFunctions: (receiver: Receiver, queue: QueueEntry[]) => void;
  trackVideo: typeof trackVideo;
}
export interface Host extends Window {
  amplitude?: (AmplitudeQueue & Partial<AmplitudeGlobal>) | undefined;
}
