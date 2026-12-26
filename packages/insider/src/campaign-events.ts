import {
  CUSTOM_PRODUCTS,
  RECOMMENDATION_PRODUCTS,
  SOCIAL_PRODUCTS,
  TEMPLATE_PRODUCTS,
} from "./aliases.js";
import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import type { EventSender } from "./events-api.js";
import type { Site } from "./site.js";

const reported = new Set([
  ...TEMPLATE_PRODUCTS,
  "notification-center",
  ...SOCIAL_PRODUCTS,
  ...RECOMMENDATION_PRODUCTS,
  ...CUSTOM_PRODUCTS,
]);

/** Add impressions and clicks of campaigns to the visitor's profile. */
export const createCampaignEvents =
  (site: Site, campaigns: Campaigns, events: EventSender) =>
  (
    campaign: CampaignSettings | undefined,
    name: "onsite_click" | "onsite_impression",
    keepAlive = true
  ) => {
    if (campaign && reported.has(campaign.pa)) {
      events.sendAlways(
        [
          {
            event_name: name,
            event_params: {
              camp_id: campaigns.builderOf(campaign.id) ?? false,
              camp_type: CUSTOM_PRODUCTS.includes(campaign.pa) ? 1 : 0,
              sid: site.session.id,
              source_platform: site.device.platform,
              variant_id: campaigns.variantOf(campaign),
            },
          },
        ],
        keepAlive
      );
    }
  };
export type CampaignEvents = ReturnType<typeof createCampaignEvents>;
