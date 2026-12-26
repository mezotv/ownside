import type { Reporter } from "./reporter.js";
import type { CampaignRule } from "./settings.js";

/** Call the rules of the campaigns. A rule that throws does not match. */
export const createCampaignRules = (
  rules: Record<string, CampaignRule>,
  report: Reporter["report"]
) => ({
  get: (id: number | string) => rules[id],
  /** Whether the page or the visitor meets a rule. Unknown rules never match. */
  test(id: number | string, builderId?: number) {
    const rule = rules[id];
    if (!rule) {
      return false;
    }
    try {
      return rule.test(builderId === undefined ? {} : { builderId }) === true;
    } catch (error) {
      report(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  },
});
export type CampaignRules = ReturnType<typeof createCampaignRules>;
