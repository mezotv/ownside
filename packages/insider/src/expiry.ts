import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { HOUR, inFuture, MINUTE, SECOND } from "./clock.js";
import { CAMPAIGN_PREFIX, isCampaignName, PUSH_PREFIX } from "./names.js";
import type { Site } from "./site.js";
import { debounced } from "./triggers.js";

const visit = 30 * MINUTE;
const visitEnd = () => inFuture(visit) / SECOND;
const isPast = (time: Fields[string]) => Date.now() > Number(time) * SECOND;

/** Keep campaigns that count for one visit alive while the visitor is active. */
export const createExpiry = (site: Site, campaigns: Campaigns) => {
  const { session, settings, signal, store } = site;
  const save = (
    { id, ...campaign }: CampaignSettings,
    data: Fields,
    expires = campaigns.expiry({ id, ...campaign })
  ) => store.update(CAMPAIGN_PREFIX + id, data, expires);

  const extendDate = (
    campaign: CampaignSettings,
    data: Fields,
    name: "clDa" | "joDa" | "salesLogDuration"
  ) => {
    if (data[name]) {
      data[name] = visitEnd();
      save(campaign, data);
    }
  };
  const extendSales = (campaign: CampaignSettings, data: Fields) => {
    if (isPast(data.salesLogDuration)) {
      return;
    }
    if (campaign.sbg) {
      data.salesLogDuration = visitEnd();
      data.isSessionBasedSalesLogDuration = true;
    } else if (data.salesLogDuration) {
      return;
    } else {
      data.salesLogDuration = inFuture((campaign.sld || 1) * HOUR) / SECOND;
    }
    save(campaign, data);
  };
  const extendCampaign = (name: string, data: Fields, expires = 0) => {
    const campaign = campaigns.get(name.replace(CAMPAIGN_PREFIX, ""));
    if (!campaign) {
      return;
    }
    const dates = [
      ["isSessionBasedSalesLogDuration", "salesLogDuration"],
      ["isSessionBasedJoin", "joDa"],
      ["isSessionBasedClose", "clDa"],
    ] as const;
    for (const [flag, date] of dates) {
      if (data[flag] && !isPast(data[date])) {
        extendDate(campaign, data, date);
      }
    }
    const isOver = Date.now() > expires && campaign.pa === "tab-talk";
    if (data.isSessionBasedCookieTime && !isOver) {
      save(campaign, data, inFuture(visit));
    }
  };
  const extendPush = (name: string, data: Fields, expires?: number) => {
    if (
      data.goTp === "session" &&
      data.salesLogDuration &&
      !isPast(data.salesLogDuration)
    ) {
      store.update(
        name,
        { ...data, salesLogDuration: visitEnd() },
        data.reElDa ? expires : visitEnd()
      );
    }
  };
  const extendAll = () => {
    for (const { expires, name, value } of store.entries()) {
      if (isCampaignName(name)) {
        extendCampaign(name, { ...fieldsOf(value) }, expires);
      } else if (name.startsWith(PUSH_PREFIX)) {
        extendPush(name, { ...fieldsOf(value) }, expires);
      }
    }
    session.start();
  };
  return {
    follow() {
      const extend = debounced(signal, 250, extendAll);
      const activity = settings.partner.gaV2Active
        ? ["scroll", "mousedown", "touchstart"]
        : ["scroll", "click"];
      for (const name of activity) {
        document.addEventListener(name, extend, { signal });
      }
    },
    /** Set for how long an impression counts. */
    update(campaign: CampaignSettings) {
      const stored = campaigns.storage(campaign.id);
      if (!stored) {
        return;
      }
      const data = { ...stored };
      if (campaign.sbc) {
        if (isPast(data.joDa)) {
          return;
        }
        data.isSessionBasedJoin = true;
        extendDate(campaign, data, "joDa");
      }
      if (campaign.sbcl) {
        if (isPast(data.clDa)) {
          return;
        }
        data.isSessionBasedClose = true;
        extendDate(campaign, data, "clDa");
      }
      extendSales(campaign, data);
      if (campaign.sbre) {
        data.isSessionBasedCookieTime = true;
        save(campaign, data, inFuture(visit));
      } else {
        save(campaign, data);
      }
    },
  };
};
export type Expiry = ReturnType<typeof createExpiry>;
