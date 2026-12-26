import type { Fields } from "@ownside/core/values";

import type { CampaignEvents } from "../campaign-events.js";
import type { CampaignSettings } from "../campaign-settings.js";
import { SHOWN } from "../campaigns.js";
import type { Campaigns } from "../campaigns.js";
import { LOG } from "../logs.js";
import type { Logs, SendOptions } from "../logs.js";
import type { Site } from "../site.js";

const table = "campLogs";

/** Log what visitors do with templates. */
export const createTemplateLogs = (
  { bus, memory }: Site,
  parts: { campaigns: Campaigns; logs: Logs; sendEvent: CampaignEvents }
) => {
  const { campaigns, logs, sendEvent } = parts;
  const closed = new Set<string>();
  const send = (id: string, payload: Fields, options?: SendOptions) =>
    logs.send(LOG.campaign, { table, ...payload, campId: id }, options);
  const logImpression = (
    campaign: CampaignSettings,
    type: string,
    keepAlive: boolean
  ) => {
    campaigns.record(campaign.id, SHOWN);
    send(campaign.id, { type }, { keepAlive });
    sendEvent(campaign, "onsite_impression");
  };
  return {
    close(id: string, isAnnounced = true) {
      campaigns.record(id, "closed", isAnnounced);
      if (!closed.has(id)) {
        closed.add(id);
        send(id, { type: "camp-step1-close" });
      }
    },
    coupon(id: string, code: string) {
      logs.send(LOG.campaign, {
        campId: id,
        referer: code,
        type: "notify-coupon",
      });
    },
    impression(campaign: CampaignSettings, keepAlive = true) {
      const { hbie, id } = campaign;
      const status = campaigns.status(id);
      if (hbie) {
        logImpression(campaign, "camp-step-hit", keepAlive);
      } else if (!status[SHOWN] && !status.closed) {
        bus.dispatch("campaign:impression:log:sent", campaign);
        logImpression(campaign, "camp-step1", keepAlive);
      }
    },
    join(campaign: CampaignSettings, details: Fields = {}, isAnnounced = true) {
      const { hbie, id } = campaign;
      if (hbie && memory.joined.has(id)) {
        return;
      }
      campaigns.record(id, "joined", isAnnounced);
      memory.joined.add(id);
      send(
        id,
        { ...details, type: hbie ? "camp-step-click" : "camp-join" },
        { keepAlive: true }
      );
      sendEvent(campaign, "onsite_click");
    },
  };
};
export type TemplateLogs = ReturnType<typeof createTemplateLogs>;
