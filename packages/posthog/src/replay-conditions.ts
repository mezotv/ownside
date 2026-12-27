import type { Engine } from "./engine.js";
import type { ReplaySettings } from "./replay-settings.js";
import type { ReplayStart } from "./replay-start.js";
import type { Properties } from "./values.js";

export type TriggerState =
  | "trigger_activated"
  | "trigger_disabled"
  | "trigger_pending";
export type ReplayStatus =
  | "active"
  | "buffering"
  | "disabled"
  | "paused"
  | "rrweb_error"
  | "sampled";
export type TriggerKind = "event" | "url";

export interface TriggerHooks {
  /** A trigger may have turned recording on. */
  activated: (kind?: TriggerKind) => void;
  /** Something that the recording itself should mention. */
  noted: (tag: string, payload: Properties) => void;
  started: (reason: string, details?: Properties) => void;
}

export const debugNames = {
  event: "$sdk_debug_replay_event_trigger_status",
  flag: "$sdk_debug_replay_linked_flag_trigger_status",
  groups: "$sdk_debug_replay_trigger_groups_count",
  matched: "$sdk_debug_replay_matched_recording_trigger_groups",
  type: "$sdk_debug_replay_remote_trigger_matching_config",
  url: "$sdk_debug_replay_url_trigger_status",
} as const;
export const activatedNames: Record<TriggerKind, string> = {
  event: "$session_recording_event_trigger_activated_session",
  url: "$session_recording_url_trigger_activated_session",
};
export const pastMinimum = "$session_past_minimum_duration";
export const pendingLabels = {
  event: "event condition not matched",
  flag: "linked flag condition not matched",
  url: "URL condition not matched",
} as const;

/** Give the same answer for one session everywhere, without storing it on a server. */
export const isSampled = (seed: string, rate: number) => {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-code-point, unicorn/prefer-math-trunc -- PostHog's hash is defined on 32-bit integers and UTF-16 units.
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 100 < Math.min(Math.max(rate * 100, 0), 100);
};

export const combine = (
  states: readonly TriggerState[],
  matchAny: boolean
): TriggerState => {
  const known = new Set(states);
  known.delete("trigger_disabled");
  if (known.size === 0) {
    return "trigger_disabled";
  }
  const needsMore = matchAny
    ? !known.has("trigger_activated")
    : known.has("trigger_pending");
  return needsMore ? "trigger_pending" : "trigger_activated";
};

/** What both generations of trigger settings can answer. */
export interface Triggers {
  readonly status: ReplayStatus;
  readonly minimumDuration: number | undefined;
  readonly pending: boolean;
  /** Conditions that still hold recording back, in words. */
  readonly waiting: string[];
  onUrl: (url: string) => void;
  onEvent: (event: string, properties: Properties) => void;
  onPending: (pending: ReplayStart) => void;
  decide: (sessionId: string) => void;
  /** Turn recording on, whatever the settings say. */
  force: (kind: TriggerKind | "flag" | "sampling") => void;
  forget: () => void;
  stop: () => void;
}

export interface Source {
  engine: Engine;
  settings: ReplaySettings;
  sessionId: () => string;
  hooks: TriggerHooks;
}
