import type { Consent } from "./consent.js";
import type { createEmitter } from "./emitter.js";
import type { Logger } from "./logger.js";
import type { CaptureResult, Config, Transport } from "./options.js";
import type { Persistence } from "./persistence.js";
import type { PageRequest } from "./requests.js";
import type { Router } from "./router.js";
import type { ScrollTracker } from "./scroll.js";
import type { Session } from "./session.js";
import type { Properties } from "./values.js";

export interface CaptureOptions {
  $set?: Properties;
  $set_once?: Properties;
  $unset?: string[];
  timestamp?: Date;
  uuid?: string;
  /** Skip the queue and send in this task. */
  send_instantly?: boolean;
  transport?: Transport;
  skip_client_rate_limiting?: boolean;
  _batchKey?: string;
  _url?: string;
  _noTruncate?: boolean;
}

/** Instructions that only the client's own features give. */
export interface CaptureDetails {
  /** Stored properties that this event must not carry. */
  omit?: readonly string[];
  /** Extra properties that a shortened flag event keeps. */
  keep?: readonly string[];
  /** See the finished properties. Return false to drop the event. */
  resolved?: (properties: Properties) => boolean;
  /** Finished properties from an earlier moment. */
  prepared?: Properties;
  /** A `before_send` function threw. */
  failed?: () => void;
}

export interface Messages {
  /** An event passed every check and is about to be sent. */
  captured: CaptureResult;
}

/** What the parts of the client share. */
export interface Host {
  readonly config: Config;
  readonly consent: Consent;
  readonly events: ReturnType<typeof createEmitter<Messages>>;
  readonly log: Logger;
  readonly persistence: Persistence;
  readonly router: Router;
  readonly scroll: ScrollTracker;
  /** Absent while cookieless mode forbids sessions. */
  readonly session: Session | undefined;
  readonly sessionStore: Persistence;
  /** Aborts when the client is disposed. */
  readonly signal: AbortSignal;
  /** Settings that PostHog returned for the project. */
  readonly settings: Properties | undefined;
  readonly capturing: boolean;
  /** Whether the last event was dropped by the rate limit. */
  readonly limited: boolean;
  readonly distinctId: string;
  readonly groups: Properties;
  capture: (
    event: string,
    properties?: Properties | null,
    options?: CaptureOptions,
    details?: CaptureDetails
  ) => CaptureResult | undefined;
  /** Return the properties an event would have now, without sending it. */
  describeEvent: (event: string, properties?: Properties) => Properties;
  send: (request: PageRequest) => void;
}

/** One optional capability. Every hook may be missing. */
export interface Feature {
  start?: () => void;
  /** Wait for listeners that need the first feature flag update. */
  readonly beforeFlags?: Promise<void> | undefined;
  /** Apply project settings, or their absence after a failed request. */
  onSettings?: (settings: Properties | undefined) => void;
  /** Apply options that the page changed. */
  onOptions?: () => void;
  /** Deliver data that belongs to the visitor who is about to be forgotten. */
  beforeReset?: () => void;
  /** Deliver data that the visitor still allowed. */
  beforeOptOut?: () => void;
  /** Close what the visitor could still use after a refusal. */
  onRefused?: () => void;
  /** The visitor's choice started or stopped sessions. */
  onSessionReplaced?: () => void;
  onReset?: () => void;
  /** Start again for the next visitor. */
  afterReset?: () => void;
  /** Drop data that was collected and may no longer be sent. */
  discard?: () => void;
  /** Deliver collected data before the page goes away. */
  onUnload?: () => void;
  /** Deliver data that follows the page leave event. */
  onLeft?: () => void;
  dispose?: () => void;
}
