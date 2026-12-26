import { isPresent } from "@ownside/core/values";

import { audienceAnswer } from "./audiences.js";
import { chooseByBandit } from "./bandit.js";
import { evaluate } from "./conditions.js";
import { toError } from "./emitter.js";
import { bucketPoint, holdbackPoint } from "./hashing.js";
import { isSingleExperiment } from "./project.js";
import type {
  Audience,
  Campaign,
  Condition,
  Experiment,
  Group,
  Variation,
  WeightRange,
} from "./project.js";
import type { Decision, DecisionTicket } from "./records.js";
import type { Runtime } from "./runtime.js";

/** An expected outcome, such as a visitor outside every audience. */
class NotEligibleError extends Error {
  override name = "NotEligibleError";
}

const total = 10_000;
const choose = (
  visitorId: string,
  entityId: string,
  ranges: WeightRange[] | null | undefined
) => {
  const point = bucketPoint(visitorId, entityId);
  const range = ranges?.find((item) => Number(item.endOfRange) > point);
  if (!range) {
    throw new Error("Unable to choose candidate");
  }
  return range.entityId;
};

const isEligible = (experiment: Experiment, audienceIds: string[]) =>
  !experiment.audienceIds ||
  Boolean(
    evaluate<Exclude<Condition, Condition[]>>(experiment.audienceIds, (id) =>
      audienceIds.includes(String(id))
    )
  );

const bucketedVariation = (
  runtime: Runtime,
  experiment: Experiment,
  ticket: DecisionTicket
) => {
  const {
    bucketingStrategy,
    deployed,
    id,
    variations,
    weightDistributions: ranges,
  } = experiment;
  const [only, ...others] = variations;
  if (!only) {
    throw new NotEligibleError(`No variations in selected experiment "${id}"`);
  }
  if (!ranges && others.length) {
    throw new NotEligibleError(
      `On selected experiment "${id}", weightDistributions must be defined if # variations > 1`
    );
  }
  const { activationId, bucketingId = "", preferredVariationMap } = ticket;
  if (bucketingStrategy === "impression") {
    return others.length
      ? choose(`${bucketingId}${activationId ?? ""}`, id, ranges)
      : only.id;
  }
  const bucketed = others.length ? choose(bucketingId, id, ranges) : only.id;
  const preferred = preferredVariationMap?.[id];
  if (deployed || !preferred) {
    return bucketed;
  }
  if (!variations.some((variation) => variation.id === preferred)) {
    runtime.usage.feature("stickyBucketing", ["stoppedVariation"], id);
    return null;
  }
  if (preferred !== bucketed) {
    runtime.usage.feature("stickyBucketing", ["preferredVariation"], id);
  }
  return preferred;
};
const selectVariation = (
  runtime: Runtime,
  experiment: Experiment,
  ticket: DecisionTicket
) => {
  const bucketed = bucketedVariation(runtime, experiment, ticket);
  if (bucketed === null) {
    return null;
  }
  const id = chooseByBandit(runtime, experiment, bucketed) || bucketed;
  const variation = experiment.variations.find((item) => item.id === id);
  if (!variation) {
    throw new NotEligibleError(`Unable to find selected variation: "${id}".`);
  }
  return variation;
};

const experimentById = (campaign: Campaign, id: string) => {
  const experiment = campaign.experiments.find((item) => item.id === id);
  if (!experiment) {
    throw new NotEligibleError("Unable to find selected experiment.");
  }
  return experiment;
};
const evenRanges = (ids: string[]) => {
  const share = Math.round(total / ids.length);
  return ids.map((entityId, index) => ({
    endOfRange: index === ids.length - 1 ? total : share * (index + 1),
    entityId,
  }));
};
/** Use the published weights. Invalid weights fall back to equal shares. */
const weightedRanges = (ids: string[], weights: Record<string, number>) => {
  const shares = ids.map((id) => weights[id]).filter(isPresent);
  let sum = 0;
  for (const share of shares) {
    sum += share;
  }
  if (shares.length < ids.length || sum > total) {
    return evenRanges(ids);
  }
  let end = 0;
  return ids.map((entityId, index) => {
    const share = shares[index] ?? 0;
    const scaled = sum < total ? Math.floor((share / sum) * total) : share;
    end = sum < total && index === ids.length - 1 ? total : end + scaled;
    return { endOfRange: end, entityId };
  });
};
/** Share the space of experiments that the visitor cannot join. */
const remainingRanges = (ids: string[], level: WeightRange[]) => {
  const widths = level.map(({ endOfRange, entityId }, index) => ({
    entityId,
    width: Number(endOfRange) - Number(level[index - 1]?.endOfRange ?? 0),
  }));
  const open = widths.filter(({ entityId }) => ids.includes(entityId));
  let sum = 0;
  for (const { width } of open) {
    sum += width;
  }
  let end = 0;
  return open.map(({ entityId, width }, index) => {
    end =
      index === open.length - 1
        ? total
        : end + Math.round((total * width) / sum);
    return { endOfRange: end, entityId };
  });
};
const experimentAtLevel = (
  campaign: Campaign,
  level: WeightRange[],
  ticket: DecisionTicket
) => {
  const ids = level
    .map(({ entityId }) => entityId)
    .filter((id) =>
      isEligible(experimentById(campaign, id), ticket.audienceIds)
    );
  if (!ids.length) {
    return;
  }
  const open = level.filter(({ endOfRange }) => endOfRange === null).length;
  const weights = campaign.decisionMetadata?.experimentWeights;
  if (open && open < level.length) {
    throw new NotEligibleError(
      "You must specify weights for all or none of the experiments in each priority layer."
    );
  }
  const shared = weights ? weightedRanges(ids, weights) : evenRanges(ids);
  const ranges = open ? shared : remainingRanges(ids, level);
  const id = choose(ticket.bucketingId ?? "", campaign.id, ranges);
  return experimentById(campaign, id);
};

interface Selection {
  experiment: Experiment;
  variation: Variation | null;
}
const changesPage = (variation: Variation | null, pageId: string | undefined) =>
  Boolean(
    variation?.actions?.some(
      (action) => action.pageId === pageId && action.changes.length
    )
  );
const selectByPriority = (
  runtime: Runtime,
  campaign: Campaign,
  ticket: DecisionTicket
): Selection => {
  const { experimentPriorities: levels, offerConsistency } =
    campaign.decisionMetadata ?? {};
  if (!levels) {
    throw new NotEligibleError(
      "No decisionMetadata.experimentPriorities on layer."
    );
  }
  for (const level of levels) {
    const experiment = experimentAtLevel(campaign, level, ticket);
    if (experiment) {
      const variation = selectVariation(runtime, experiment, ticket);
      if (!offerConsistency || changesPage(variation, ticket.pageId)) {
        return { experiment, variation };
      }
    }
  }
  throw new NotEligibleError("No eligible experiment and variation found.");
};
const selectFirst = (campaign: Campaign, { audienceIds }: DecisionTicket) => {
  const [experiment] = campaign.experiments;
  if (!experiment || !isEligible(experiment, audienceIds)) {
    throw new NotEligibleError(
      `Audience conditions failed for experiment: "${experiment?.id}".`
    );
  }
  return experiment;
};

export const decideCampaign = (
  runtime: Runtime,
  campaign: Campaign,
  ticket: DecisionTicket
): Decision => {
  const { concluded, experiments, holdback = 0, id, policy } = campaign;
  if (policy !== "equal_priority" && !isSingleExperiment(policy)) {
    throw new Error(`No deciders found for policy: ${policy}`);
  }
  const decision: Decision = {
    experimentId: null,
    isLayerConcluded: Boolean(concluded),
    isLayerHoldback: holdbackPoint(ticket.bucketingId ?? "", id) < holdback,
    layerId: id,
    variationId: null,
  };
  if (!experiments.length) {
    throw new NotEligibleError("No experiments in layer.");
  }
  try {
    if (policy === "equal_priority") {
      const selection = selectByPriority(runtime, campaign, ticket);
      decision.experimentId = selection.experiment.id;
      decision.variationId = selection.variation?.id ?? null;
    } else {
      const experiment = selectFirst(campaign, ticket);
      decision.experimentId = experiment.id;
      decision.variationId =
        selectVariation(runtime, experiment, ticket)?.id ?? null;
    }
  } catch (error) {
    if (error instanceof NotEligibleError) {
      decision.reason = error.message;
    } else {
      decision.error = toError(error);
      decision.error.name = "DecisionEngineError";
      runtime.events.fail(decision.error);
    }
  }
  return decision;
};

/** Holdback removes a visitor only from campaigns with a single experiment. */
export const isInCohort = (campaign: Campaign, decision: Decision) =>
  Boolean(decision.experimentId && decision.variationId) &&
  !(isSingleExperiment(campaign.policy) && decision.isLayerHoldback);

/** Pick the campaign of a mutually exclusive group. */
export const decideGroup = (runtime: Runtime, group: Group) => {
  const { buckets, usage, visitor } = runtime;
  const preferred = buckets.campaigns[group.id];
  const point = bucketPoint(visitor.id ?? "", group.id);
  const range = group.weightDistributions.find(
    ({ endOfRange }) => Number(endOfRange) > point
  );
  const bucketed =
    range && range.entityId !== "None" ? range.entityId : undefined;
  if (preferred && preferred !== range?.entityId) {
    usage.feature("stickyBucketing", ["preferredLayer"], group.id);
  }
  // A hole in the group keeps every visitor out, even one it had before.
  const chosen = bucketed && (preferred ?? bucketed);
  return group.weightDistributions.some(({ entityId }) => entityId === chosen)
    ? chosen
    : undefined;
};

export const createTicket = (
  runtime: Runtime,
  campaign: Campaign,
  audiences: Audience[],
  pageId?: string
): DecisionTicket => {
  const { activation, buckets, catalog, visitor } = runtime;
  return {
    activationId: activation.id,
    audienceIds: audiences
      .filter((audience) => audienceAnswer(runtime, audience))
      .map(({ id }) => id),
    bucketingId: visitor.id ?? "",
    globalHoldback: catalog.holdback ?? 0,
    ...(pageId ? { pageId } : undefined),
    preferredVariationMap: buckets.variations[campaign.id],
  };
};
