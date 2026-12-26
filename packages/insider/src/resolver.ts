import type { CampaignRules } from "./campaign-rules.js";
import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { MINUTE, nowSeconds } from "./clock.js";
import { FLOW } from "./flow.js";
import type { Site } from "./site.js";
import { isInline } from "./templates/placement.js";
import { isBehavioral } from "./triggers.js";
import type { UserSegments } from "./user-segments.js";

// These products check their hours on Insider's servers.
const hourless = new Set([
  "web-push",
  "notification-center",
  "whatsapp-business",
  "mobile-messaging",
]);
/** The product number of campaigns that change the page itself. */
const pageCampaign = 20;
interface ResolveOptions {
  /** The visitor does not have to belong to the campaign's variation. */
  isForEveryone?: boolean;
  /** Replaces the campaign's own rule about the page. */
  matches?: (campaign: CampaignSettings) => boolean;
}
const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const languageOf = (language: string) =>
  language.toLowerCase().replaceAll("-", "_");
const timeToday = (hours: string) => {
  const [hour = 0, minute = 0, second = 0] = hours.split(":").map(Number);
  return new Date().setHours(hour, minute, second, 0);
};
const isDuringHours = ({ dd, pa }: CampaignSettings) => {
  if (!dd || hourless.has(pa)) {
    return true;
  }
  const today = weekdays[new Date().getDay()] ?? "";
  if (!dd.d.includes("all") && !dd.d.includes(today)) {
    return false;
  }
  const now = Date.now();
  return timeToday(dd.st) < now && timeToday(dd.e) + MINUTE > now;
};

/** Decide which campaigns this visitor sees on this page. */
export const createResolver = (
  site: Site,
  campaigns: Campaigns,
  rules: CampaignRules,
  segments: UserSegments
) => {
  const { device, flow, settings } = site;
  const builderOf = (id: string) =>
    settings.campaignBuilders[campaigns.builderOf(id) ?? ""];

  const suitsConsent = ({
    fl = Number.POSITIVE_INFINITY,
  }: CampaignSettings) => {
    if (flow.essentialOnly) {
      return fl <= FLOW.essential;
    }
    return !flow.analyticsOnly || fl <= FLOW.analytics;
  };
  /** Campaigns that another part of Insider starts. */
  const isStartedElsewhere = ({ id, ist, it }: CampaignSettings) => {
    const builder = builderOf(id);
    const variation = builder?.vs.find(({ vi }) => String(vi) === String(id));
    return Boolean(
      variation?.ratio === 0 || builder?.iac || builder?.dmrc || ist || it
    );
  };
  const suitsLanguage = ({ lang }: CampaignSettings) => {
    const wanted = Array.isArray(lang)
      ? lang.map((language) => languageOf(language))
      : languageOf(lang);
    return (
      wanted.includes("all_all") ||
      wanted.includes(languageOf(String(site.rules("getLang")))) ||
      wanted.includes(languageOf(String(site.rules("getLocale"))))
    );
  };
  const matches = (campaign: CampaignSettings) => {
    const [trigger] = campaign.si?.t ?? [];
    return trigger !== undefined && rules.test(trigger);
  };
  const suitsVisitor = ({ hus, si }: CampaignSettings) => {
    const [segment] = si?.s ?? [];
    // Segments of Insider's servers are not part of a standard account file.
    return !hus && (segment === undefined || rules.test(segment));
  };
  /** Google's Lighthouse measures the page without campaigns that change it. */
  const isMeasured = (campaign: CampaignSettings) =>
    Boolean(settings.partner.gbe) &&
    navigator.userAgent.includes("Chrome-Lighthouse") &&
    (campaign.pt === pageCampaign ||
      (Boolean(campaign.pageSettings?.locationConfig) && isInline(campaign)));
  const suits = (campaign: CampaignSettings, options: ResolveOptions) =>
    suitsConsent(campaign) &&
    !isMeasured(campaign) &&
    !isStartedElsewhere(campaign) &&
    (campaign.pl === "all" || campaign.pl === device.platform) &&
    suitsLanguage(campaign) &&
    campaign.ads < nowSeconds() &&
    campaign.ade > nowSeconds() &&
    isDuringHours(campaign) &&
    (options.isForEveryone || segments.includes(campaign.id)) &&
    (options.matches ?? matches)(campaign) &&
    suitsVisitor(campaign);

  return {
    /** Whether the page meets the campaign's rule. */
    matches,
    /** Campaigns that wait for the visitor come last. Then the priority counts. */
    resolve(
      list: CampaignSettings[],
      products: readonly string[] = ["all"],
      options: ResolveOptions = {}
    ): CampaignSettings[] {
      const suitable = list
        .filter(
          (campaign) =>
            products.includes("all") || products.includes(campaign.pa)
        )
        .filter((campaign) => suits(campaign, options))
        .toSorted((left, right) => (left.p ?? 0) - (right.p ?? 0));
      return [
        ...suitable.filter((campaign) => !isBehavioral(campaign)),
        ...suitable.filter((campaign) => isBehavioral(campaign)),
      ];
    },
  };
};
export type Resolver = ReturnType<typeof createResolver>;
