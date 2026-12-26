import type { Engine } from "./engine.js";
import { matchesPattern } from "./property-match.js";
import type { Source, Triggers } from "./replay-conditions.js";
import { GroupTriggers } from "./replay-group-triggers.js";
import { ProjectTriggers } from "./replay-project-triggers.js";
import type { ReplaySettings } from "./replay-settings.js";

export { pastMinimum as minimumReached } from "./replay-conditions.js";

export const createTriggers = (source: Source): Triggers =>
  source.settings.groups.length > 0
    ? new GroupTriggers(source)
    : new ProjectTriggers(source);

const overrideNames = {
  event: "$replay_override_event_trigger",
  flag: "$replay_override_linked_flag",
  sampling: "$replay_override_sampling",
  url: "$replay_override_url_trigger",
} as const;
export type Override = keyof typeof overrideNames;
/** Remember an override for a recorder that has not started yet. */
export const saveOverride = ({ persistence }: Engine, kind: Override) =>
  persistence.register({ [overrideNames[kind]]: true });
/** Return the overrides that wait for a recorder, and forget them. */
export const takeOverrides = ({ persistence }: Engine): Override[] =>
  (["sampling", "flag", "event", "url"] as const).filter((kind) => {
    const name = overrideNames[kind];
    const waits = Boolean(persistence.get(name));
    if (waits) {
      persistence.unregister(name);
    }
    return waits;
  });

export const matchesBlocklist = (
  url: string,
  { urlBlocklist }: ReplaySettings
) => urlBlocklist.some((rule) => matchesPattern(url, rule));
export const startReason = "$session_recording_start_reason";
export const activityReason = (reason?: string) =>
  reason && /^[\w.-]{1,64}$/u.test(reason) ? reason : undefined;
