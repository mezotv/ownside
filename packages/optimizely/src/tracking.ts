import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import type { Fields } from "@ownside/core/values";

import { addEvent } from "./behavior-events.js";
import type { EventData } from "./emitter.js";
import { isExcluded } from "./exclusion.js";
import { flushExperiences, trackExperience } from "./google-analytics.js";
import { activeTags, pageTags } from "./page-states.js";
import type {
  Campaign,
  EventDefinition,
  Experiment,
  PageDefinition,
} from "./project.js";
import { referrerOf, visitorFeatures } from "./providers.js";
import type { Decision, DecisionTicket, Relay } from "./records.js";
import { saveRelay } from "./relay.js";
import type { Runtime } from "./runtime.js";
import {
  attributesFrom,
  clientName,
  clientVersion,
  flushTracker,
  measure,
  plainProperties,
  sessionId,
  trackBatch,
  trackDecision,
  trackEvent,
  trackVisitor,
} from "./tracker.js";
import { everyPage } from "./visitor.js";

const stamp = () => ({ timestamp: Date.now(), uuid: randomId() });
const canTrack = ({ directives }: Runtime) => directives.tracking;
/** Tell listeners about an event. Pages do not see it while tracking is off. */
const announce = (runtime: Runtime, data: EventData) =>
  runtime.events.emit(
    { data, name: "trackEvent", type: "analytics" },
    !canTrack(runtime)
  );

export const trackActivation = (runtime: Runtime) => {
  if (isExcluded(runtime) || !canTrack(runtime)) {
    return;
  }
  const event = { entity_id: null, type: "client_activation", ...stamp() };
  trackVisitor(runtime);
  trackEvent(runtime, event, visitorFeatures(runtime));
};

export interface CustomEvent {
  definition?: EventDefinition | undefined;
  name: string;
  properties?: Fields | undefined;
  tags?: Fields | undefined;
}
export const trackCustom = (runtime: Runtime, event: CustomEvent) => {
  if (isExcluded(runtime)) {
    return;
  }
  const { name, properties = {}, tags = {} } = event;
  const definition =
    event.definition ??
    Object.values(runtime.catalog.events).find((item) => item.apiName === name);
  const all = {
    ...(definition?.pageId
      ? pageTags(runtime, definition.pageId)
      : activeTags(runtime)),
    ...tags,
  };
  const category = definition?.category || "other";
  const { revenue: _revenue, ...plain } = all;
  const { revenue } = tags;
  announce(runtime, {
    apiName: definition?.apiName,
    category,
    metrics: revenue ? { revenue } : {},
    name: definition ? definition.name || definition.apiName : name,
    properties,
    tags: plain,
    type: "custom",
  });
  if (!canTrack(runtime)) {
    return;
  }
  addEvent(runtime, { category, name, revenue, tags: plain, type: "custom" });
  const wire = {
    entity_id: definition?.id,
    key: name,
    ...stamp(),
    properties: plainProperties(properties),
    type: category,
    ...measure(runtime, all),
  };
  trackEvent(runtime, wire, visitorFeatures(runtime));
};

export const trackClick = (runtime: Runtime, event: EventDefinition) => {
  if (isExcluded(runtime)) {
    return;
  }
  const { apiName, eventType: type } = event;
  const category = event.category || "other";
  const tags = pageTags(runtime, event.pageId);
  const name = event.name || apiName;
  announce(runtime, { apiName, category, metrics: {}, name, tags, type });
  if (!canTrack(runtime)) {
    return;
  }
  addEvent(runtime, { category, name: apiName, tags, type });
  const wire = {
    entity_id: event.id,
    key: apiName,
    ...stamp(),
    type: category,
    ...measure(runtime, tags),
  };
  trackEvent(runtime, wire, visitorFeatures(runtime));
};

export const trackView = (
  runtime: Runtime,
  page: PageDefinition,
  tags: Fields
) => {
  if (isExcluded(runtime)) {
    return;
  }
  const { apiName = "", category, id } = page;
  const type = "pageview";
  const name = page.name || apiName;
  announce(runtime, { apiName, category, metrics: {}, name, tags, type });
  if (!canTrack(runtime)) {
    return;
  }
  addEvent(runtime, { category, name: apiName, tags, type });
  const wire = {
    entity_id: id,
    key: apiName,
    ...stamp(),
    type: "view_activated",
    ...measure(runtime, tags),
  };
  trackEvent(runtime, wire, visitorFeatures(runtime));
  const state = runtime.pageStates[id];
  if (state) {
    state.activationEventId = wire.uuid;
  }
};

const describeDecision = (
  runtime: Runtime,
  decisionId: string,
  decision: Decision,
  ticket: DecisionTicket,
  campaign: Campaign,
  experiment: Experiment | undefined
): Relay => {
  const { activation, catalog, visitor } = runtime;
  const { experimentId, layerId, variationId } = decision;
  const variation = experiment?.variations.find(({ id }) => id === variationId);
  return {
    accountId: catalog.accountId,
    activationId: activation.id ?? "",
    clientName,
    clientVersion,
    decisionId,
    decisionTicketAudienceIds: ticket.audienceIds,
    experimentId,
    experimentName: experiment?.name || null,
    integrationSettings: {
      ...campaign.integrationSettings,
      ...experiment?.integrationSettings,
    },
    integrationStringVersion: campaign.integrationStringVersion || 1,
    layerId,
    layerName: campaign.name ?? null,
    layerPolicy: campaign.policy,
    namespace: catalog.namespace,
    pageId: ticket.pageId || null,
    projectId: catalog.projectId,
    referrer: referrerOf(runtime),
    revision: String(catalog.revision),
    sessionId: runtime.session.sessionId ?? "",
    timestamp: Date.now(),
    variationId,
    variationName: variation?.name || null,
    visitorId: visitor.id ?? "",
  };
};
const redirects = (experiment: Experiment | undefined) =>
  experiment?.variations.some(({ actions = [] }) =>
    actions.some(({ changes }) =>
      changes.some(({ type }) => type === "redirect")
    )
  );
/** Send what waits, for pages that release events or leave for a redirect. */
export const releaseEvents = (runtime: Runtime) => {
  flushExperiences(runtime);
  flushTracker(runtime);
};

export const trackCampaign = (
  runtime: Runtime,
  decision: Decision,
  ticket: DecisionTicket,
  campaign: Campaign
) => {
  if (isExcluded(runtime)) {
    return;
  }
  const { experimentId, layerId } = decision;
  const id = randomId();
  const state = runtime.decisions[layerId]?.[ticket.pageId || everyPage];
  if (state) {
    state.decisionEventId = id;
    runtime.save("decisions");
  }
  const experiment = experimentId
    ? campaign.experiments.find((item) => item.id === experimentId)
    : undefined;
  const relay = describeDecision(
    runtime,
    id,
    decision,
    ticket,
    campaign,
    experiment
  );
  const leaves = runtime.redirect.campaignId === campaign.id;
  if (leaves) {
    saveRelay(runtime, relay);
  }
  if (!canTrack(runtime)) {
    return;
  }
  if (!leaves) {
    trackExperience(runtime, relay, decision.isLayerHoldback);
  }
  if (!decision.isLayerConcluded) {
    const { timestamp } = relay;
    trackDecision(
      runtime,
      { entity_id: layerId, timestamp, type: "campaign_activated", uuid: id },
      visitorFeatures(runtime)
    );
  }
  if (redirects(experiment)) {
    runtime.tracker.beacon = true;
    releaseEvents(runtime);
    runtime.tracker.beacon = false;
  }
};

const relayedBatch = (runtime: Runtime, relay: Relay) => ({
  account_id: relay.accountId,
  anonymize_ip: runtime.catalog.anonymizeIP ?? undefined,
  client_name: relay.clientName ?? clientName,
  client_version: relay.clientVersion,
  project_id: relay.projectId,
  visitors: [
    {
      attributes: attributesFrom(visitorFeatures(runtime)),
      session_id: sessionId,
      snapshots: [
        {
          decisions: [
            {
              campaign_id: relay.layerId,
              experiment_id: relay.experimentId,
              is_campaign_holdback: false,
              variation_id: relay.variationId,
            },
          ],
          events: [
            {
              entity_id: relay.layerId,
              timestamp: relay.timestamp,
              type: "campaign_activated",
              uuid: relay.decisionId,
            },
          ],
        },
      ],
      visitor_id: relay.visitorId,
    },
  ],
});
/** Send the decision of the page that redirected here, once storage is shared. */
export const trackRedirect = (runtime: Runtime) => {
  const { redirect, signal } = runtime;
  const { relay, tracked } = redirect;
  const { promise, resolve } = Promise.withResolvers<null>();
  if (isExcluded(runtime) || !canTrack(runtime) || !relay || tracked) {
    resolve(null);
    return promise;
  }
  trackExperience(runtime, relay, false);
  const token = randomId();
  const finish = () => {
    if (redirect.tracked) {
      return;
    }
    runtime.events.off(token);
    redirect.tracked = true;
    trackBatch(runtime, relayedBatch(runtime, relay));
    resolve(null);
  };
  later(signal, 1000, finish);
  runtime.events.on({
    filter: { name: "originsSynced", type: "lifecycle" },
    handler: finish,
    token,
  });
  return promise;
};
