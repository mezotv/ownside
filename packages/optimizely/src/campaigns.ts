import { later } from "@ownside/core/client";

import {
  actionsOf,
  applyAction,
  prepareAction,
  releaseActions,
} from "./actions.js";
import { whenAudiencesKnown } from "./audiences.js";
import {
  createTicket,
  decideCampaign,
  decideGroup,
  isInCohort,
} from "./decisions.js";
import { toError } from "./emitter.js";
import type { EventData, OptimizelyEvent } from "./emitter.js";
import { lazily } from "./lazy.js";
import { pageTags } from "./page-states.js";
import { parseTags } from "./pages.js";
import type { Campaign, Change, PageDefinition } from "./project.js";
import type { ActionItem, Decision, DecisionTicket } from "./records.js";
import { recordState } from "./relay.js";
import { isParsed } from "./runtime.js";
import type { Runtime } from "./runtime.js";
import { trackCampaign, trackView } from "./tracking.js";

export const recordDecision = (
  runtime: Runtime,
  decision: Decision,
  ticket: DecisionTicket
) => {
  const { activation, catalog } = runtime;
  const { pageId } = ticket;
  recordState(runtime, {
    decision,
    decisionActivationId: activation.id,
    decisionTicket: ticket,
    decisionTimestamp: Date.now(),
    layerId: decision.layerId,
    namespace: catalog.namespace,
    pageId,
    revision: catalog.revision,
  });
};
/** Keep the choice, so that later visits show the same variation. */
const remember = (runtime: Runtime, campaign: Campaign, decision: Decision) => {
  const { buckets, save } = runtime;
  const { experimentId, variationId } = decision;
  if (experimentId && variationId) {
    buckets.variations[campaign.id] = {
      ...buckets.variations[campaign.id],
      [experimentId]: variationId,
    };
  }
  if (campaign.groupId) {
    buckets.campaigns[campaign.groupId] = campaign.id;
  }
  save("buckets");
};

/** Copies keep pages from changing the project. Functions stay shared. */
const copyCampaign = (campaign: Campaign): Campaign => ({
  ...campaign,
  experiments: campaign.experiments.map((experiment) => ({
    ...experiment,
    variations: experiment.variations.map((variation) => ({ ...variation })),
  })),
});

const announceDecision = (
  runtime: Runtime,
  campaign: Campaign,
  decision: Decision,
  ticket: DecisionTicket
) => {
  const { catalog, events } = runtime;
  const audiences = ticket.audienceIds.map((id) => ({
    id,
    name: catalog.audiences[id]?.name,
  }));
  events.lifecycle("layerDecided", {
    audiences,
    decision,
    decisionTicket: ticket,
    layer: campaign,
  });
  const { isLayerHoldback, layerId, ...rest } = decision;
  const data: EventData = {
    audiences,
    decision: {
      ...rest,
      campaignId: layerId,
      isCampaignHoldback: isLayerHoldback,
    },
    decisionTicket: ticket,
  };
  lazily(runtime, data, "campaign", { group: "campaignEvent" }, () =>
    copyCampaign(campaign)
  );
  events.lifecycle("campaignDecided", data);
};
const visible = ({ attributes, selector, type, value }: Change) => ({
  type,
  ...(selector === undefined ? undefined : { selector }),
  ...(attributes === undefined ? undefined : { attributes }),
  ...(value === undefined ? undefined : { value }),
});
const describeAction = (action: ActionItem) => ({
  ...action,
  changeSet: action.changeSet.map(visible),
});
const announceAction = (runtime: Runtime, action: ActionItem) => {
  const { experimentId, layerId, pageId, type, variationId } = action;
  const data: EventData = {
    campaignId: layerId,
    experimentId,
    pageId,
    type,
    variationId,
  };
  lazily(runtime, data, "changes", { group: "actionAppliedEvent" }, () =>
    action.changeSet.map(visible)
  );
  runtime.events.emit({ data, name: "applied", type: "action" });
};
const applyActions = async (
  runtime: Runtime,
  decision: Decision,
  actions: ActionItem[]
) => {
  const applyOne = async (action: ActionItem) => {
    await applyAction(runtime, action);
    announceAction(runtime, action);
  };
  await Promise.all(actions.map(applyOne));
  const data: EventData = { decision };
  lazily(
    runtime,
    data,
    "actions",
    { group: "appliedAllForDecisionEvent" },
    () => actions.map(describeAction)
  );
  runtime.events.emit({ data, name: "appliedAllForDecision", type: "action" });
};

const recordUsage = (
  { usage }: Runtime,
  campaign: Campaign,
  actions: ActionItem[]
) => {
  const { id, integrationSettings, policy } = campaign;
  usage.feature("policy", [policy], id);
  const types = actions.flatMap(({ changeSet }) =>
    changeSet.map(({ type }) => type)
  );
  if (types.length) {
    usage.feature("changeTypes", [...new Set(types)], id);
  }
  const integrations = Object.keys(integrationSettings ?? {}).map((name) =>
    Number.isNaN(Number(name)) ? name : "custom"
  );
  if (integrations.length) {
    usage.feature("integrations", [...new Set(integrations)], id);
  }
};

const runTicket = (
  runtime: Runtime,
  campaign: Campaign,
  ticket: DecisionTicket,
  pageIds: string[]
) => {
  const decision = decideCampaign(runtime, campaign, ticket);
  recordDecision(runtime, decision, ticket);
  remember(runtime, campaign, decision);
  const all = actionsOf(campaign, decision);
  const actions = all.filter(
    ({ pageId }) => pageId === undefined || pageIds.includes(pageId)
  );
  const isShown =
    !decision.isLayerHoldback &&
    Boolean(decision.experimentId && decision.variationId);
  if (isShown) {
    for (const action of actions) {
      prepareAction(runtime, action);
    }
  }
  for (const _pageId of pageIds) {
    trackCampaign(runtime, decision, ticket, campaign);
  }
  announceDecision(runtime, campaign, decision, ticket);
  if (runtime.signal.aborted) {
    return;
  }
  if (decision.error) {
    throw decision.error;
  }
  recordUsage(runtime, campaign, all);
  if (isInCohort(campaign, decision) && isShown) {
    // A change can wait for its element forever, so flush() ignores it.
    void applyActions(runtime, decision, actions);
  }
};

/** Decide a campaign now, or as soon as its audiences are known. */
const decide = (runtime: Runtime, campaign: Campaign, pageIds: string[]) => {
  const { promise, reject, resolve } = Promise.withResolvers<null>();
  const offers = campaign.decisionMetadata?.offerConsistency;
  whenAudiencesKnown(runtime, campaign, (audiences) => {
    try {
      const tickets = offers
        ? pageIds.map((id) => createTicket(runtime, campaign, audiences, id))
        : [createTicket(runtime, campaign, audiences)];
      for (const ticket of tickets) {
        if (runtime.signal.aborted) {
          break;
        }
        const { pageId } = ticket;
        runTicket(runtime, campaign, ticket, pageId ? [pageId] : pageIds);
      }
      resolve(null);
    } catch (error) {
      reject(toError(error));
    }
  });
  return promise;
};

/** The campaigns to decide. A group offers at most one of its campaigns. */
const selectCampaigns = (runtime: Runtime, pageIds: string[]) => {
  const { catalog, usage } = runtime;
  const isRelated = (campaign: Campaign) =>
    campaign.pageIds?.some((id) => pageIds.includes(id));
  const campaigns = Object.values(catalog.campaigns).filter(isRelated);
  const groups = new Set(campaigns.flatMap(({ groupId }) => groupId || []));
  const chosen: Campaign[] = [];
  for (const group of Object.values(catalog.groups)) {
    if (!groups.has(group.id)) {
      continue;
    }
    const id = decideGroup(runtime, group);
    if (!id) {
      usage.feature("layerFeatures", ["mutex"], group.id);
      continue;
    }
    const campaign = catalog.campaigns[id];
    if (campaign && isRelated(campaign)) {
      usage.feature("layerFeatures", ["mutex"], group.id);
      chosen.push(campaign);
    }
  }
  return [...chosen, ...campaigns.filter(({ groupId }) => !groupId)];
};
const decideForPages = async (runtime: Runtime, pageIds: string[]) => {
  try {
    await Promise.all(
      selectCampaigns(runtime, pageIds).map((campaign) =>
        decide(
          runtime,
          campaign,
          (campaign.pageIds ?? []).filter((id) => pageIds.includes(id))
        )
      )
    );
  } catch (error) {
    runtime.events.fail(toError(error));
  }
  if (!runtime.signal.aborted) {
    runtime.events.lifecycle("campaignsDecided", { pageIds });
  }
};

/** Page tags can only be read once the document is complete. */
const trackActivePage = (runtime: Runtime, page: PageDefinition) => {
  if (runtime.signal.aborted) {
    return;
  }
  if (!isParsed()) {
    later(runtime.signal, 1000, () => trackActivePage(runtime, page));
    return;
  }
  parseTags(runtime, page);
  trackView(runtime, page, pageTags(runtime, page.id));
};

const detailOf = ({ data }: OptimizelyEvent): EventData => {
  const detail: object = data instanceof Object ? data : {};
  // SAFETY: Only pages.ts emits the two events below, and it sends EventData.
  return detail as EventData;
};
/** Decide campaigns when pages activate, and undo changes when they end. */
export const observeCampaigns = (runtime: Runtime) => {
  const { events } = runtime;
  events.on({
    filter: { name: "viewsActivated", type: "lifecycle" },
    handler(event) {
      const { views = [] } = detailOf(event);
      const pageIds = views.map(({ id }) => id);
      runtime.track(decideForPages(runtime, pageIds));
      for (const page of views) {
        trackActivePage(runtime, page);
      }
    },
  });
  events.on({
    filter: { name: "pageDeactivated", type: "lifecycle" },
    handler(event) {
      const { page } = detailOf(event);
      if (page) {
        releaseActions(runtime, page);
      }
    },
  });
};
