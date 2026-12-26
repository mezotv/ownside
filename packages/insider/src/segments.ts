import type { CampaignRules } from "./campaign-rules.js";
import type { Logs } from "./logs.js";
import { LOG } from "./logs.js";
import type { RuleIds } from "./settings.js";
import type { Site } from "./site.js";

/** Count the visitor once in every custom segment whose rules match. */
export const joinCustomSegments = (
  { flow, settings, store }: Site,
  rules: CampaignRules,
  logs: Logs
) => {
  if (flow.analyticsOnly) {
    return;
  }
  const matches = (ids: RuleIds["s"]) =>
    ids?.[0] === undefined || rules.test(ids[0]);
  for (const { ade, id, si } of settings.misc.customSegments) {
    const name = `cus${id}`;
    const isJoining =
      !store.get(name) && si?.t?.[0] !== undefined && matches(si.t);
    if (isJoining && matches(si.s)) {
      store.set(name, 1, { expires: ade * 1000 });
      logs.send(LOG.segment, { customSegmentId: id, logType: "impression" });
    }
  }
};
