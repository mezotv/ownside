import { randomId } from "@ownside/core/crypto";
import { fieldsOf, isText, listOf, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { fieldOfCondition } from "./audiences.js";
import { behaviorCounts, behaviorEvents } from "./behavior-events.js";
import { localTimestamp } from "./clock.js";
import { hexHash } from "./hashing.js";
import type { Experiment } from "./project.js";
import { customValue } from "./providers.js";
import type { BanditChoice } from "./records.js";
import type { Runtime } from "./runtime.js";
import { customerIds } from "./visitor.js";

const endpoint = "https://prediction.cmab.optimizely.com/predict";
const day = 86_400_000;

const campaignOf = ({ experimentMetadata, id }: Experiment) =>
  experimentMetadata?.layerId || id;
const storeChoice = (
  runtime: Runtime,
  campaignId: string,
  experimentId: string,
  choice: BanditChoice
) => {
  const { bandits } = runtime.buckets;
  bandits[campaignId] = { ...bandits[campaignId], [experimentId]: choice };
  runtime.save("buckets");
};
const isComplete = (choice: BanditChoice) =>
  Boolean(
    choice.variationId &&
    choice.visitorId &&
    choice.cmabUUID &&
    choice.stSessionTimeout &&
    choice.stAbsoluteTimeout &&
    choice.userAttributeHash
  );
const isExpired = ({ stAbsoluteTimeout = "" }: BanditChoice) =>
  Date.now() - new Date(stAbsoluteTimeout).getTime() > day;

/** A stored choice is final while the visitor is held back, and for a day. */
const isUsable = (
  runtime: Runtime,
  experiment: Experiment,
  choice: BanditChoice
) => {
  if (!isComplete(choice)) {
    return false;
  }
  const { decisions } = runtime;
  const states = Object.values(decisions[campaignOf(experiment)] ?? {});
  return (
    states.some(({ decision }) => decision.isLayerHoldback) ||
    (experiment.variations.some(({ id }) => id === choice.variationId) &&
      !isExpired(choice))
  );
};

const show = (value: Value) => {
  if (value === null || value === undefined) {
    return "";
  }
  return isText(value) ? value : JSON.stringify(value);
};
const attributesOf = (
  runtime: Runtime,
  experiment: Experiment,
  forRequest: boolean
) => {
  const { cmabAttributes: attributes } = experiment.experimentMetadata ?? {};
  if (!attributes) {
    return [];
  }
  const { profile } = runtime.visitor;
  const custom = attributes.customAttributes.map(
    ({ clientApiName, id, type }) =>
      // oxlint-disable-next-line sort-keys -- The stored hash covers the members in this order.
      ({
        id,
        type,
        value: show(customValue(runtime, id)),
        client_api_name: clientApiName,
      })
  );
  const standard = attributes.standardAttributes.map(({ id, type }) => ({
    id,
    type,
    value:
      forRequest && id === "time_and_day"
        ? localTimestamp(new Date())
        : show(profile[fieldOfCondition(id)]),
  }));
  const behavior =
    forRequest && attributes.vbaAttributes?.length
      ? behaviorCounts(attributes.vbaAttributes, behaviorEvents(runtime))
      : [];
  return [...custom, ...standard, ...behavior];
};

const requestVariation = (
  runtime: Runtime,
  experiment: Experiment,
  choiceId: string
) => {
  const { catalog, signal, visitor } = runtime;
  if (signal.aborted) {
    return;
  }
  const body = JSON.stringify({
    instances: [
      {
        attributes: attributesOf(runtime, experiment, true),
        cmabUUID: choiceId,
        dcpCustomerIds: customerIds(runtime, catalog.dcpKeyfieldLocators ?? []),
        dcpServiceId: catalog.dcpServiceId ?? null,
        experimentId: experiment.id,
        variationIds: experiment.variations.map(({ id }) => id),
        visitorId: visitor.id,
      },
    ],
  });
  try {
    // Changes must apply before the page paints, so the choice cannot wait.
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${endpoint}/${experiment.id}`, false);
    xhr.send(body);
    const reply = fieldsOf(parseValue(xhr.responseText));
    const [prediction] = listOf(reply["predictions"]);
    const id = String(fieldsOf(prediction)["variation_id"] ?? "");
    const known = experiment.variations.some((item) => item.id === id);
    return xhr.status === 200 && known ? id : undefined;
  } catch (error) {
    runtime.log.error("The prediction request failed", String(error));
  }
};

/** End the choices of other experiments in the campaign. */
const expireOthers = (runtime: Runtime, experiment: Experiment) => {
  const campaignId = campaignOf(experiment);
  const choices = Object.entries(runtime.buckets.bandits[campaignId] ?? {});
  for (const [id, choice] of choices) {
    if (id !== experiment.id && !choice.isTimeout) {
      storeChoice(runtime, campaignId, id, { ...choice, isTimeout: true });
    }
  }
};

/** Ask a contextual bandit for the variation, once a day for each visitor. */
export const chooseByBandit = (
  runtime: Runtime,
  experiment: Experiment,
  bucketed: string
) => {
  expireOthers(runtime, experiment);
  const { allocationPolicy } = experiment.experimentMetadata ?? {};
  if (allocationPolicy !== "contextual-multi-arm-bandit") {
    return bucketed;
  }
  const campaignId = campaignOf(experiment);
  const current = runtime.buckets.bandits[campaignId]?.[experiment.id];
  if (current && isUsable(runtime, experiment, current)) {
    return current.variationId;
  }
  const cmabUUID = randomId();
  const variationId =
    requestVariation(runtime, experiment, cmabUUID) ?? bucketed;
  const now = new Date().toISOString();
  const attributes = attributesOf(runtime, experiment, false);
  storeChoice(runtime, campaignId, experiment.id, {
    cmabUUID,
    isTimeout: false,
    stAbsoluteTimeout: now,
    stSessionTimeout: now,
    userAttributeHash: hexHash(JSON.stringify(attributes)),
    variationId,
    visitorId: runtime.visitor.id,
  });
  return variationId;
};

/** The ID that links a sent decision to its prediction. */
export const predictionId = (
  runtime: Runtime,
  campaignId: string,
  experimentId: string | null
) => {
  const choice = runtime.buckets.bandits[campaignId]?.[experimentId ?? ""];
  const isCurrent =
    choice && !choice.isTimeout && isComplete(choice) && !isExpired(choice);
  if (experimentId && isCurrent) {
    const stSessionTimeout = new Date().toISOString();
    const renewed = { ...choice, stSessionTimeout };
    storeChoice(runtime, campaignId, experimentId, renewed);
  }
  return choice?.cmabUUID;
};
