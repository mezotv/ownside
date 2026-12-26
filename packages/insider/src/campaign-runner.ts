import { quietly } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";

import { TEMPLATE_PRODUCTS } from "./aliases.js";
import type { Architect } from "./architect.js";
import { createCampaignEvents } from "./campaign-events.js";
import type { CampaignRules } from "./campaign-rules.js";
import type { Campaigns } from "./campaigns.js";
import { inDays, MINUTE, nowSeconds, SECOND } from "./clock.js";
import { createCustomCampaigns } from "./custom-campaigns.js";
import type { CampaignParts } from "./custom-campaigns.js";
import type { EventSender } from "./events-api.js";
import { createExpiry } from "./expiry.js";
import type { Logs } from "./logs.js";
import { createMessagingCampaigns } from "./messaging-campaigns.js";
import { CAMPAIGN_PREFIX } from "./names.js";
import type { Profile } from "./profile.js";
import { createResolver } from "./resolver.js";
import { followShown } from "./shown.js";
import type { Site } from "./site.js";
import { createTabTalk } from "./templates/tab-talk.js";
import { createTemplateCampaigns } from "./templates/template-campaigns.js";
import { createTriggers } from "./triggers.js";
import { createUserSegments } from "./user-segments.js";

const visit = (30 * MINUTE) / SECOND;

/** A page can ask Insider to tell it when the campaigns are ready. */
const announce = () => {
  const pageShow = Object.getOwnPropertyDescriptor(
    window,
    "insPageShow"
  )?.value;
  if (isCallable(pageShow)) {
    pageShow();
  }
};

/** Show the account's campaigns on one page view. */
export const createCampaignRunner = (
  site: Site,
  parts: {
    architect: Architect;
    campaigns: Campaigns;
    events: EventSender;
    logs: Logs;
    profile: Pick<Profile, "leadId" | "sendAttributes">;
    rules: CampaignRules;
  }
) => {
  const { settings, signal, store } = site;
  const { campaigns, logs, profile, rules } = parts;
  const segments = createUserSegments(site, campaigns, rules);
  const resolver = createResolver(site, campaigns, rules, segments);
  const shared: CampaignParts = {
    campaigns,
    expiry: createExpiry(site, campaigns),
    leadId: profile.leadId,
    logs,
    resolver,
    sendAttributes: profile.sendAttributes,
    sendEvent: createCampaignEvents(site, campaigns, parts.events),
    triggers: createTriggers(site, campaigns, resolver.matches),
  };
  const custom = createCustomCampaigns(site, shared);
  const templates = createTemplateCampaigns(site, shared);
  const tabTalk = createTabTalk(site, shared, templates.logs);
  const messages = createMessagingCampaigns(site, campaigns);
  signal.addEventListener(
    "abort",
    () => {
      templates.removeAll();
      custom.restore();
    },
    { once: true }
  );

  const showAll = () => {
    segments.store();
    custom.showAll();
    void quietly(
      templates.showAll(site.settings.campaigns.info, TEMPLATE_PRODUCTS)
    );
    tabTalk.showAll(site.settings.campaigns.info);
    parts.architect.showAll(resolver, shared.triggers);
    messages.showAll(resolver, shared.triggers);
  };
  const readsHistory = settings.targetingModules.segment
    .split("|")
    .includes("checkCampaignHistory");
  const showAfterHistory = async () => {
    await site.history.load();
    if (!signal.aborted) {
      showAll();
      if (readsHistory) {
        announce();
      }
    }
  };
  return {
    /** Remember in which visit a campaign showed. */
    addSessions() {
      for (const { name, value } of site.flow.analyticsOnly
        ? []
        : campaigns.stored()) {
        const known = campaigns.storage(name.replace(CAMPAIGN_PREFIX, ""));
        const campaign = campaigns.get(name.replace(CAMPAIGN_PREFIX, ""));
        const expires = inDays(campaign?.ct ?? 1);
        const now = nowSeconds();
        if (known && value && !known.salesSesId) {
          store.update(
            name,
            { salesSesId: site.session.id, salesSesTime: now },
            expires
          );
        } else if (
          known?.salesSesId === site.session.id &&
          Number(known?.salesSesTime) + visit <= now
        ) {
          store.update(name, { salesSesTime: now }, expires);
        }
      }
    },
    announce() {
      if (!readsHistory) {
        announce();
      }
    },
    follow() {
      followShown(site, campaigns);
      shared.expiry.follow();
    },
    segments,
    /** Campaigns wait for the visitor's history only if a rule reads it. */
    start() {
      if (settings.partner.euscfs || readsHistory) {
        void quietly(showAfterHistory());
      } else {
        void quietly(site.history.load());
        showAll();
      }
    },
    templates,
    triggers: shared.triggers,
  };
};
export type CampaignRunner = ReturnType<typeof createCampaignRunner>;
