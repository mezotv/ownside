import type { CampaignSettings } from "./campaign-settings.js";
import { SHOWN } from "./campaigns.js";
import type { Campaigns, Interaction } from "./campaigns.js";
import { EVENTS } from "./events.js";
import type { Site } from "./site.js";

interface InteractionDetail {
  builderId: number | false;
  campaignId: string;
  status: Interaction;
}

/** Keep the list of visible campaigns and the visitor's history. */
export const followShown = (
  { bus, history, shown, signal }: Site,
  campaigns: Campaigns
) => {
  const add = (campaign: CampaignSettings) => {
    const { historyTargeting, id } = campaign;
    shown[id] = campaign;
    if (id && historyTargeting !== false && !campaigns.isControlGroup(id)) {
      history.add(id, SHOWN, campaigns.builderOf(id));
    }
    bus.dispatch(EVENTS.campaignVisible, campaign);
  };
  for (const name of [
    EVENTS.customCampaignShown,
    EVENTS.infoCampaignShown,
    EVENTS.architectCampaignShown,
  ]) {
    bus.on<CampaignSettings>(signal, name, add);
  }
  bus.on<InteractionDetail>(
    signal,
    EVENTS.interaction,
    ({ builderId, campaignId, status }) =>
      history.add(campaignId, status, builderId || undefined)
  );
};
