import type { Fields } from "@ownside/core/values";

import type { CampaignSettings } from "../campaign-settings.js";
import type { Interaction } from "../campaigns.js";
import type { CampaignParts } from "../custom-campaigns.js";
import type { Site } from "../site.js";
import type { Coupons } from "./coupons.js";
import type { TemplateLogs } from "./template-logs.js";
import type { TriggerButton } from "./trigger-button.js";

/** A template that is on the page now. */
export interface ShownTemplate {
  campaign: CampaignSettings;
  id: string;
  /** Ends when the template leaves the page. */
  life: AbortSignal;
  /** The campaign's settings together with what Insider's service returned. */
  settings: Fields;
  wrapper: HTMLElement;
}
/** What the parts of a template share. */
export interface TemplateTools {
  button: TriggerButton;
  coupons: Coupons;
  logs: TemplateLogs;
  parts: CampaignParts;
  remove: (id: string) => void;
  site: Site;
}

/**
 * Do something that the visitor's history counts. Some interactions already count
 * themselves, others do not.
 */
export const countOnce = (
  { parts: { campaigns }, site: { history } }: TemplateTools,
  id: string,
  interaction: Interaction,
  task: () => void
) => {
  if (campaigns.isControlGroup(id)) {
    task();
    return;
  }
  const before = history.sum([id], interaction);
  task();
  if (history.sum([id], interaction) === before) {
    history.add(id, interaction, campaigns.builderOf(id));
  }
};
