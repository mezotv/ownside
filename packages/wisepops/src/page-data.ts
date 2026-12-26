import type { Fields } from "@ownside/core/values";

import type { CampaignId } from "./session.js";

/** The campaign experiment that a visitor takes part in. */
export interface Experiment {
  campaignId: CampaignId;
  campaignName: string;
  /** Below zero for the control group. */
  variationId: number;
  variationLabel: string;
}
export interface Recommendations {
  model?: string;
  products: Fields[];
}
export type AutoPageview = boolean | string;

/** Facts about this page. They are gone after a reload. */
export const createPageData = () => {
  const wisebrain = new Map<string, string>();
  const experiments = new Map<string, Experiment>();
  const recommendations = new Map<string, Record<string, Recommendations>>();
  const triggers = new Map<string, string[]>();
  let arrival: Date | undefined;
  let autoPageview: AutoPageview = "url";
  let location: Fields = { city: null, country: null, region: null };
  let device: string | null = null;
  let ip = "";
  let captchaKey: string | undefined;
  let channel: string | null = null;
  return {
    /** When the page called Wisepops for the first time. */
    arrival() {
      arrival ??= new Date();
      return arrival;
    },
    autoPageview: () => autoPageview,
    captchaKey: () => captchaKey,
    channel: () => channel,
    debug: () => ({
      activeTriggerTypes: Object.fromEntries(triggers),
      arrivalOnPage: arrival,
      autoPageview,
      banditEventIds: {},
      banditIds: {},
      device,
      experiments: Object.fromEntries(experiments),
      ip,
      location,
      recommendations: Object.fromEntries(recommendations),
      trafficChannel: channel,
      wisebrainIds: Object.fromEntries(wisebrain),
      ...(captchaKey !== undefined && { recaptchaSiteKey: captchaKey }),
    }),
    device: () => device,
    experiment: (id: CampaignId) => experiments.get(String(id)),
    ip: () => ip,
    location: () => location,
    recommendations: (id: CampaignId, block: string) =>
      recommendations.get(String(id))?.[block],
    setArrival(time?: number) {
      arrival = new Date((arrival ? undefined : time) || Date.now());
    },
    setAutoPageview(mode: AutoPageview) {
      autoPageview = mode;
    },
    setCampaign(
      id: CampaignId,
      facts: {
        experiment?: Experiment | undefined;
        recommendations?: Record<string, Recommendations> | undefined;
        triggers: string[];
        wisebrainId?: string | undefined;
      }
    ) {
      const key = String(id);
      triggers.set(key, facts.triggers);
      if (facts.wisebrainId) {
        wisebrain.set(key, facts.wisebrainId);
      }
      if (facts.experiment) {
        experiments.set(key, facts.experiment);
      }
      if (facts.recommendations) {
        recommendations.set(key, facts.recommendations);
      }
    },
    setCaptchaKey(key: string) {
      captchaKey = key;
    },
    setChannel(next: string | null) {
      channel = next;
    },
    setDevice(next: string) {
      device = next;
    },
    setIp(next: string) {
      ip = next;
    },
    setLocation(next: Fields) {
      location = next;
    },
    triggers: (id: CampaignId) => triggers.get(String(id)),
    wisebrain: (id: CampaignId) => wisebrain.get(String(id)),
  };
};
export type PageData = ReturnType<typeof createPageData>;
