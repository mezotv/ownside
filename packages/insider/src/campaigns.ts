import { isFields, isPresent } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { CUSTOM_PRODUCTS, BANNER_PRODUCTS } from "./aliases.js";
import type { Bus } from "./bus.js";
import type { CampaignBuilder, CampaignSettings } from "./campaign-settings.js";
import { inDays, inFuture, MINUTE, nowSeconds } from "./clock.js";
import { EVENTS } from "./events.js";
import { CAMPAIGN_PREFIX } from "./names.js";
import type { StoredEntry, Store } from "./store.js";

export type Interaction = "closed" | "joined" | "step1-displayed";
export type CampaignStatus = Record<Interaction, boolean>;
export const SHOWN = "step1-displayed";
const architect = 50;
const lettered = new Set([...CUSTOM_PRODUCTS, ...BANNER_PRODUCTS]);

const flag = (stored: Fields, name: Interaction) => Boolean(stored[name]);
const visitEnd = () => Math.round(inFuture(30 * MINUTE) / 1000);
/** Whether an earlier click or closing still keeps the campaign away. */
const isRecent = (time: number, hours = 0, forVisit = false) =>
  forVisit
    ? nowSeconds() < time
    : time > 0 && time + hours * 3600 > nowSeconds();

/** The campaigns of the account and what the visitor did with them. */
export const createCampaigns = (options: {
  builders: Record<string, CampaignBuilder>;
  bus: Bus;
  list: CampaignSettings[];
  store: Store;
}) => {
  const { builders, bus, list, store } = options;
  const byId = new Map(
    list.toReversed().map((campaign) => [String(campaign.id), campaign])
  );
  const builderIds = new Map(
    Object.entries(builders)
      .toReversed()
      .flatMap(([id, { vs }]) => vs.map(({ vi }) => [String(vi), Number(id)]))
  );
  const stored = (id: string) => {
    const value = store.get(CAMPAIGN_PREFIX + id);
    return isFields(value) ? value : undefined;
  };
  const registry = {
    all: list,
    builderOf: (id: string) => builderIds.get(String(id)),
    expiry: (campaign: CampaignSettings | undefined) =>
      isPresent(campaign?.ct) ? inDays(campaign.ct) : undefined,
    /** The first variation that is not the control group. */
    firstVariation: (builder: number | string) =>
      registry
        .variations(builder)
        .find(({ vi }) => !registry.isControlGroup(vi)),
    get: (id: string) => byId.get(String(id)),
    isControlGroup: (id: string) =>
      registry
        .variations(builderIds.get(String(id)) ?? "")
        .some(({ type, vi }) => String(vi) === String(id) && type === "cg"),
    /** The builders whose campaigns the visitor clicked. */
    joinedBuilders: () =>
      registry.stored().flatMap(({ name }) => {
        const id = name.replace(CAMPAIGN_PREFIX, "");
        const builder = builderIds.get(id);
        return registry.status(id).joined && builder ? [builder] : [];
      }),
    /** Remember what the visitor did, and tell the page. */
    record(id: string, interaction: Interaction, isAnnounced = true) {
      const isKnown = interaction === SHOWN || registry.isControlGroup(id);
      if (isAnnounced && !isKnown) {
        bus.dispatch(EVENTS.interaction, {
          builderId: builderIds.get(id) ?? false,
          campaignId: id,
          status: interaction,
        });
      }
      if (registry.status(id)[interaction]) {
        return;
      }
      const campaign = byId.get(id);
      const time: Record<Interaction, Fields> = {
        closed: { clDa: campaign?.sbcl ? visitEnd() : nowSeconds() },
        joined: { joDa: campaign?.sbc ? visitEnd() : nowSeconds() },
        "step1-displayed": { viDa: nowSeconds() },
      };
      store.update(
        CAMPAIGN_PREFIX + id,
        { [interaction]: true, ...time[interaction] },
        registry.expiry(campaign)
      );
    },
    status(id: string): CampaignStatus {
      const data = stored(id) ?? {};
      const campaign = byId.get(String(id));
      const isShown = flag(data, SHOWN);
      const joined = flag(data, "joined");
      const closed = flag(data, "closed");
      const isOwn = campaign?.id.includes("c") && !campaign.idet;
      if (isOwn || campaign?.pt === architect) {
        return { closed, joined, "step1-displayed": isShown };
      }
      const keepsClosed = isRecent(
        Number(data.clDa),
        campaign?.ccl,
        campaign?.sbcl
      );
      const keepsJoined = isRecent(
        Number(data.joDa),
        campaign?.jcl,
        campaign?.sbc
      );
      return {
        closed: closed && keepsClosed,
        joined: joined && (keepsClosed || keepsJoined),
        "step1-displayed": isShown,
      };
    },
    storage: stored,
    stored: (): StoredEntry[] =>
      store.entries().filter(({ name }) => name.includes(CAMPAIGN_PREFIX)),
    /** The ID as a number. Some products put a letter in front of it. */
    variantOf: ({ id, pa }: CampaignSettings) =>
      Number(lettered.has(pa) ? id.replace(/^c/u, "") : id),
    variations: (builder: number | string) => builders[builder]?.vs ?? [],
  };
  return registry;
};
export type Campaigns = ReturnType<typeof createCampaigns>;
