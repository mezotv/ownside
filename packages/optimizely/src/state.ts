import { isCallable } from "@ownside/core/callable";
import { copyValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { decisionObject, decisionString } from "./analytics-strings.js";
import type { Choice, StringOptions } from "./analytics-strings.js";
import { exclusionStats } from "./exclusion.js";
import { activePages, tagsOf } from "./page-states.js";
import { isSingleExperiment } from "./project.js";
import type {
  Audience,
  Campaign,
  PageCondition,
  TagLocator,
} from "./project.js";
import type { LayerState } from "./records.js";
import { redirectedVariation } from "./relay.js";
import type { Runtime } from "./runtime.js";

interface Named {
  id: string;
  name?: string | null | undefined;
}
export interface CampaignState {
  allExperiments: Named[];
  audiences: Partial<Pick<Audience, "id" | "name">>[];
  campaignName: string | null;
  experiment: (Named & { campaignName?: string | null | undefined }) | null;
  id: string;
  isActive: boolean;
  isInCampaignHoldback: boolean;
  pageId?: string | undefined;
  reason: string | undefined;
  variation: Named | null;
  visitorRedirected: boolean;
}
export type ExperimentState = Pick<
  CampaignState,
  "audiences" | "isActive" | "reason" | "variation" | "visitorRedirected"
> & {
  experimentName: string | null | undefined;
  id: string;
  isInExperimentHoldback: boolean;
};
export interface PageReport {
  apiName?: string | undefined;
  category?: string | undefined;
  id: string;
  isActive: boolean;
  metadata: Fields;
  name?: string | null | undefined;
  staticConditions?: PageCondition | undefined;
  tags?: TagLocator[] | undefined;
}
/** A stored decision, with whether it applies to the current page. */
export type DecisionState = LayerState & {
  isActive: boolean;
  visitorRedirected: boolean;
};
/** Members that must be equal, or a function that tests each decision. */
export type StateFilter =
  | { isActive?: boolean; layerId?: string; pageId?: string }
  | ((state: DecisionState) => boolean);

const named = ({ id, name }: Named) => ({
  id,
  ...(name === undefined ? undefined : { name }),
});
const statesOf = ({ decisions }: Runtime) =>
  Object.values(decisions).flatMap((byPage) => Object.values(byPage));

const withActivity = (runtime: Runtime, state: LayerState): DecisionState => {
  const { activation, catalog, redirect } = runtime;
  const { decision, decisionActivationId, layerId } = state;
  const campaign = catalog.campaigns[layerId];
  const activeIds = new Set(activePages(runtime).map(({ id }) => id));
  const isCurrent =
    Boolean(decisionActivationId) && decisionActivationId === activation.id;
  const isOnPage = campaign?.viewIds?.some((id) => activeIds.has(id));
  const hasVariation = Boolean(decision.variationId);
  const visitorRedirected =
    hasVariation && decision.variationId === redirect.relay?.variationId;
  return {
    ...state,
    isActive:
      (hasVariation && isCurrent && Boolean(isOnPage)) || visitorRedirected,
    visitorRedirected,
  };
};
const matches = (state: DecisionState, filter: StateFilter | undefined) => {
  if (!filter) {
    return true;
  }
  if (isCallable(filter)) {
    return Boolean(filter(state));
  }
  const { isActive, layerId, pageId } = filter;
  return (
    (isActive === undefined || isActive === state.isActive) &&
    (layerId === undefined || layerId === state.layerId) &&
    (pageId === undefined || pageId === state.pageId)
  );
};
const describeState = (
  { catalog }: Runtime,
  campaign: Campaign | undefined,
  state: DecisionState
): CampaignState => {
  const { decision, decisionTicket, isActive, layerId, visitorRedirected } =
    state;
  const { experimentId, variationId } = decision;
  const experiments = campaign?.experiments ?? [];
  const experiment = experiments.find(({ id }) => id === experimentId);
  const variation = experiment?.variations.find(({ id }) => id === variationId);
  const offers = campaign?.decisionMetadata?.offerConsistency;
  const { campaignName } = experiment ?? {};
  const audiences = decisionTicket.audienceIds.map((id) => {
    const audience = catalog.audiences[id];
    return audience ? named(audience) : {};
  });
  return {
    allExperiments: experiments.map(named),
    audiences,
    campaignName: campaign?.name || null,
    experiment: experiment
      ? {
          ...named(experiment),
          ...(campaignName === undefined ? undefined : { campaignName }),
        }
      : null,
    id: layerId,
    isActive,
    isInCampaignHoldback: decision.isLayerHoldback,
    reason: decision.reason,
    variation: variation ? named(variation) : null,
    visitorRedirected,
    ...(offers ? { pageId: state.pageId } : undefined),
  };
};
interface ListOptions {
  /** Campaigns that decide for each page have several states. */
  offers?: boolean;
  onlySingle?: boolean;
}
const listStates = (
  runtime: Runtime,
  filter: StateFilter | undefined,
  { offers, onlySingle }: ListOptions
) => {
  const { campaigns } = runtime.catalog;
  const list: CampaignState[] = [];
  for (const state of statesOf(runtime)) {
    const campaign = campaigns[state.layerId];
    const isSingle = campaign && isSingleExperiment(campaign.policy);
    const isOffer = Boolean(campaign?.decisionMetadata?.offerConsistency);
    const active = withActivity(runtime, state);
    if (
      (!onlySingle || isSingle) &&
      (offers || !isOffer) &&
      matches(active, filter)
    ) {
      list.push(describeState(runtime, campaign, active));
    }
  }
  return list;
};

const choiceOf = (runtime: Runtime, campaignId: string): Choice | null => {
  const { catalog, decisions, redirect } = runtime;
  const [state] = Object.values(decisions[campaignId] ?? {});
  const campaign = catalog.campaigns[campaignId];
  const { relay } = redirect;
  if (!state || !campaign) {
    return relay
      ? {
          experiment: {
            id: relay.experimentId ?? "",
            name: relay.experimentName ?? "",
          },
          isHoldback: false,
          layer: { id: relay.layerId, name: relay.layerName ?? "" },
          policy: relay.layerPolicy,
          variation: {
            id: relay.variationId ?? "",
            name: relay.variationName ?? "",
          },
          version: relay.integrationStringVersion ?? undefined,
        }
      : null;
  }
  const { experimentId, isLayerHoldback, variationId } = state.decision;
  const experiment = campaign.experiments.find(({ id }) => id === experimentId);
  const variation = experiment?.variations.find(({ id }) => id === variationId);
  const isHeldBack = isSingleExperiment(campaign.policy) && isLayerHoldback;
  if (isHeldBack || !experiment || !variation) {
    return null;
  }
  return {
    audienceIds: experiment.audienceIds,
    experiment: { id: experiment.id, name: experiment.name ?? "" },
    isHoldback: isLayerHoldback,
    layer: { id: campaign.id, name: campaign.name ?? "" },
    policy: campaign.policy,
    variation: { id: variation.id, name: variation.name ?? "" },
    version: campaign.integrationStringVersion,
  };
};
const variationMap = (runtime: Runtime) => {
  const map: Record<
    string,
    { id: string | null; index: number | null; name: string | null | undefined }
  > = {};
  for (const { decision, layerId } of statesOf(runtime)) {
    const { experimentId, variationId: id } = decision;
    if (!experimentId) {
      continue;
    }
    const variations =
      runtime.catalog.campaigns[layerId]?.experiments.find(
        (experiment) => experiment.id === experimentId
      )?.variations ?? [];
    const index = variations.findIndex((variation) => variation.id === id);
    map[experimentId] =
      index === -1
        ? { id, index: null, name: null }
        : { id, index, name: variations[index]?.name };
  }
  return map;
};

/** The `state` module, which describes the decisions of this visitor. */
export const createState = (runtime: Runtime) => {
  const state = {
    getActivationId: () => runtime.activation.id,
    getActiveExperimentIds() {
      const lists = state.getCampaignStateLists({ isActive: true });
      const ids = Object.values(lists).flatMap((list) =>
        list.map(({ experiment }) => {
          if (!experiment) {
            throw new Error("An active campaign has no published experiment");
          }
          return experiment.id;
        })
      );
      // Numeric IDs come back in ascending order, as in the original.
      return Object.keys(Object.fromEntries(ids.map((id) => [id, true])));
    },
    getCampaignStateLists(filter?: StateFilter) {
      const lists: Record<string, CampaignState[]> = {};
      for (const item of listStates(runtime, filter, { offers: true })) {
        lists[item.id] = [...(lists[item.id] ?? []), item];
      }
      return lists;
    },
    getCampaignStates: (filter?: StateFilter) =>
      Object.fromEntries(
        listStates(runtime, filter, {}).map((item) => [item.id, item])
      ),
    getDecisionObject(options: StringOptions) {
      const choice = choiceOf(runtime, options.campaignId);
      return choice && decisionObject(runtime, choice, options);
    },
    getDecisionString(options: StringOptions) {
      const choice = choiceOf(runtime, options.campaignId);
      return choice && decisionString(runtime, choice, options);
    },
    getExperimentStates(filter?: StateFilter) {
      const states: Record<string, ExperimentState> = {};
      for (const item of listStates(runtime, filter, { onlySingle: true })) {
        const [experiment] = item.allExperiments;
        if (!experiment) {
          throw new Error(`Campaign ${item.id} has no experiment`);
        }
        const { audiences, isActive, reason, variation, visitorRedirected } =
          item;
        states[experiment.id] = {
          audiences,
          experimentName: experiment.name,
          id: experiment.id,
          isActive,
          isInExperimentHoldback: item.isInCampaignHoldback,
          reason,
          variation,
          visitorRedirected,
        };
      }
      return states;
    },
    getPageStates(filter?: (page: PageReport) => boolean) {
      const pages: Record<string, PageReport> = {};
      for (const pageState of Object.values(runtime.pageStates)) {
        const page = runtime.catalog.pages[pageState.id];
        const { apiName, category, name, staticConditions, tags } = page ?? {};
        const report: PageReport = {
          apiName,
          category,
          id: pageState.id,
          isActive: Boolean(pageState.isActive),
          metadata: tagsOf(runtime, pageState),
          name,
          staticConditions,
          tags,
        };
        if (!filter || filter(report)) {
          pages[pageState.id] = report;
        }
      }
      return pages;
    },
    getRedirectInfo() {
      const { relay } = runtime.redirect;
      const choice = redirectedVariation(runtime);
      return relay && choice && { ...choice, referrer: relay.referrer };
    },
    getTrafficExclusionStats: () => exclusionStats(runtime),
    getVariationMap: () => variationMap(runtime),
    /** Optimizely publishes a holdback for the project but never applies it. */
    isGlobalHoldback: () => false,
  };
  return state;
};
export type StateApi = ReturnType<typeof createState>;
export const visitorSnapshot = ({ visitor }: Runtime) => {
  const profile: Value = copyValue(visitor.profile);
  return profile;
};
