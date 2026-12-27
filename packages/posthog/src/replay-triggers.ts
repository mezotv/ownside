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

export const matchesBlocklist = (
  url: string,
  { urlBlocklist }: ReplaySettings
) => urlBlocklist.some((rule) => matchesPattern(url, rule));
export const startReason = "$session_recording_start_reason";
