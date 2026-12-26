import { later } from "@ownside/core/client";
import { fieldsOf, isFields, parseValue, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { CampaignSettings } from "../campaign-settings.js";
import type { Campaigns } from "../campaigns.js";
import type { Site } from "../site.js";
import { locationOf } from "./placement.js";
import type { Template } from "./template-settings.js";

const templateCampaign = 24;

/** Load the templates of campaigns, each one once. */
export const createTemplateLoader = (
  { bus, hosts, memory, network, signal }: Site,
  campaigns: Campaigns
) => {
  const known = memory.templates;
  const addressOf = ({ id, pa, pt }: CampaignSettings) => {
    if (!campaigns.isControlGroup(id)) {
      return `${hosts.info}${id}.${String(pt)}?pa=${pa}`;
    }
    const first = campaigns.firstVariation(campaigns.builderOf(id) ?? "");
    return `${hosts.info}${String(first?.vi)}.${templateCampaign}?pa=${pa}&cg=1`;
  };
  return (
    campaign: CampaignSettings,
    receive: (template?: Template) => void
  ) => {
    const toTemplate = (data: Fields): Template => ({
      campaign,
      content: textOf(data.content) ?? "",
      data,
      location: locationOf(campaign),
    });
    const delay = campaign.tto ?? 0;
    const stored = known.get(campaign.id);
    if (stored) {
      later(signal, delay, () => receive(toTemplate(stored)));
      return;
    }
    network.get(addressOf(campaign), ({ ok, text }) => {
      const data = parseValue(text);
      if (!ok || !isFields(data)) {
        receive();
        return;
      }
      later(signal, delay, () => {
        known.set(campaign.id, fieldsOf(data));
        bus.dispatch("info:data:ready", { ...campaign, ...data });
        receive(toTemplate(data));
      });
    });
  };
};
