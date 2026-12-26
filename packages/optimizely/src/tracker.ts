import { later } from "@ownside/core/client";
import { compact, isFields, isNumber } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { predictionId } from "./bandit.js";
import type { Feature } from "./providers.js";
import type {
  Attribute,
  Batch,
  Snapshot,
  WireDecision,
  WireEvent,
} from "./records.js";
import { sendEvents } from "./requests.js";
import type { Runtime } from "./runtime.js";
import {
  closeSnapshot,
  currentVisitor,
  discardEvents,
  hasEvents,
  openSnapshot,
} from "./tracker-state.js";

export const clientName = "js";
export const clientVersion = "0.265.0";
export const sessionId = "AUTO";
const simpleProblem = (value: Value) => {
  if (value === null || value === undefined) {
    return "Feature value is null";
  }
  return isFields(value) || Array.isArray(value)
    ? `Feature value is complex: "${JSON.stringify(value)}"`
    : undefined;
};
const numberProblem = (value: Value) => {
  if (value === null || value === undefined) {
    return "Metric value is null";
  }
  return isNumber(value) ? undefined : "Metric value is not numeric";
};

const reject = (runtime: Runtime, message: string) => {
  const error = new Error(message);
  error.name = "OptimizelyTrackerError";
  runtime.events.fail(error);
};
/** Split event tags into plain tags and the metrics that results can sum. */
export const measure = (runtime: Runtime, eventTags: Fields) => {
  const tags: Fields = {};
  const metrics: Partial<Record<"quantity" | "revenue" | "value", number>> = {};
  const { quantity, revenue, value, ...rest } = eventTags;
  const keep = (name: string, tag: Value) => {
    const problem = simpleProblem(tag);
    if (problem) {
      reject(runtime, `Bad value for eventTags[${name}]: ${problem}`);
    }
    return !problem;
  };
  for (const [name, tag] of Object.entries(rest)) {
    if (keep(name, tag)) {
      tags[name] = tag;
    }
  }
  if ("value" in eventTags && keep("value", value)) {
    tags["value"] = value;
  }
  const amounts = { quantity, revenue, value };
  for (const name of ["revenue", "quantity", "value"] as const) {
    const amount = amounts[name];
    if (!(name in eventTags)) {
      continue;
    }
    const problem = numberProblem(amount);
    if (problem) {
      reject(runtime, `Bad value for eventMetrics[${name}]: ${problem}`);
    } else {
      const size = Number(amount);
      metrics[name] = name === "value" ? size : Math.floor(size);
      tags[name] = metrics[name];
    }
  }
  return { ...metrics, tags };
};
/** Properties carry simple values only, and no more than 15 of them. */
export const plainProperties = (properties: Fields = {}): Fields =>
  Object.fromEntries(
    Object.entries(properties)
      .filter(([, value]) => !isFields(value) && !Array.isArray(value))
      .slice(0, 15)
  );

const shortenDecision = (decision: WireDecision): Fields => ({
  c: decision.campaign_id,
  h: decision.is_campaign_holdback,
  m: decision.metadata ? { ...decision.metadata } : {},
  v: decision.variation_id,
  x: decision.experiment_id,
});
const shortenEvent = (event: WireEvent): Fields =>
  compact({
    $: event.revenue,
    a: event.tags,
    e: event.entity_id,
    k: event.key,
    p: event.properties,
    q: event.quantity,
    t: event.timestamp,
    u: event.uuid,
    v: event.value,
    y: event.type,
  });
/** Pages without tags that activate together become one event. */
const mergeViews = (events: Snapshot["events"]) => {
  const merged = new Map<string, WireEvent>();
  for (const event of events) {
    const plain =
      event.type === "view_activated" &&
      !Object.keys(event.tags ?? {}).length &&
      event.value === undefined;
    const key = plain ? event.type : event.uuid;
    const first = merged.get(key);
    merged.set(
      key,
      first
        ? {
            ...first,
            entity_id: `${first.entity_id}-${event.entity_id}`,
            key: `${first.key}-${event.key ?? ""}`,
            timestamp: Math.max(first.timestamp, event.timestamp),
          }
        : event
    );
  }
  return [...merged.values()];
};

const shorten = (batch: Batch, activationTimestamp: number | null): Fields => {
  const { visitors, ...rest } = batch;
  return {
    ...compact(rest),
    visitors: visitors.map(({ attributes, snapshots, visitor_id }) => ({
      attributes: attributes.map((item) => ({
        e: item.entity_id,
        k: item.key,
        t: item.type,
        v: item.value,
      })),
      session_id: sessionId,
      snapshots: snapshots.map(({ decisions, events }) => ({
        activationTimestamp,
        decisions: decisions.map(shortenDecision),
        events: mergeViews(events).map(shortenEvent),
      })),
      visitor_id,
    })),
  };
};

const send = (runtime: Runtime, batch: Batch) =>
  sendEvents(
    runtime,
    shorten(batch, runtime.activation.timestamp),
    runtime.tracker.beacon
  );
/** Send everything that is waiting, unless the page holds events back. */
export const flushTracker = (runtime: Runtime) => {
  const { tracker } = runtime;
  if (!tracker.canSend || tracker.internalHold) {
    return;
  }
  const waiting = hasEvents(tracker);
  const batches = tracker.previousBatches;
  tracker.previousBatches = [];
  for (const batch of batches) {
    send(runtime, batch);
  }
  if (waiting && tracker.data) {
    closeSnapshot(tracker);
    send(runtime, tracker.data);
    discardEvents(tracker);
  }
  tracker.dirty ||= batches.length > 0;
  runtime.save("tracker");
};
/** Collect events each second at first, and send later ones at once. */
const schedule = (runtime: Runtime) => {
  const { signal, tracker } = runtime;
  if (!tracker.batching) {
    flushTracker(runtime);
    return;
  }
  runtime.save("tracker");
  if (tracker.polling) {
    return;
  }
  tracker.polling = true;
  const poll = () => {
    flushTracker(runtime);
    if (tracker.polling) {
      later(signal, 1000, poll);
    }
  };
  later(signal, 1000, poll);
  later(signal, 10_000, () => {
    tracker.batching = false;
    tracker.polling = false;
  });
};

const wireDecisions = (runtime: Runtime): WireDecision[] =>
  Object.values(runtime.decisions)
    .flatMap((states) => Object.values(states))
    .map(({ decision, layerId }) => {
      const uuid = predictionId(runtime, layerId, decision.experimentId);
      return {
        campaign_id: layerId,
        experiment_id: decision.experimentId,
        is_campaign_holdback: decision.isLayerHoldback,
        metadata: uuid ? { cmab_uuid: uuid } : {},
        variation_id: decision.variationId,
      };
    });
export const attributesFrom = (features: Feature[]): Attribute[] =>
  features
    .filter(({ value }) => !simpleProblem(value))
    .map(({ id, name, type, value }) => ({
      entity_id: id || null,
      key: name,
      type,
      value,
    }));
const describeVisitor = (runtime: Runtime, features: Feature[]) => {
  const visitor = currentVisitor(runtime.tracker);
  if (visitor) {
    visitor.attributes = attributesFrom(features);
  }
};

/** Start the visitor of an activation. Events before it belong to the last one. */
export const trackVisitor = (runtime: Runtime) => {
  const { catalog, tracker, visitor } = runtime;
  if (tracker.data) {
    closeSnapshot(tracker);
  }
  tracker.data ??= {
    account_id: catalog.accountId,
    anonymize_ip: catalog.anonymizeIP ?? undefined,
    client_name: clientName,
    client_version: clientVersion,
    enrich_decisions: true,
    project_id: catalog.projectId,
    revision: catalog.revision,
    visitors: [],
  };
  tracker.data.visitors.push({
    attributes: [],
    session_id: sessionId,
    snapshots: [],
    visitor_id: visitor.id,
  });
  tracker.decisions = wireDecisions(runtime);
  tracker.decisionEvents = [];
  tracker.dirty = true;
  schedule(runtime);
};
export const trackEvent = (
  runtime: Runtime,
  event: WireEvent,
  features: Feature[]
) => {
  const { tracker } = runtime;
  const visitor = currentVisitor(tracker);
  if (!visitor) {
    return;
  }
  if (!visitor.snapshots.length || tracker.decisionEvents.length) {
    openSnapshot(tracker);
  }
  visitor.snapshots.at(-1)?.events.push(event);
  tracker.decisions = wireDecisions(runtime);
  describeVisitor(runtime, features);
  tracker.dirty = true;
  schedule(runtime);
};
export const trackDecision = (
  runtime: Runtime,
  event: WireEvent,
  features: Feature[]
) => {
  const { tracker } = runtime;
  tracker.decisionEvents.push(event);
  tracker.decisions = wireDecisions(runtime);
  describeVisitor(runtime, features);
  tracker.dirty = true;
  schedule(runtime);
};
/** Add a finished batch, such as the decision that the last page made. */
export const trackBatch = (runtime: Runtime, batch: Batch) => {
  runtime.tracker.previousBatches.push(batch);
  runtime.tracker.dirty = true;
  schedule(runtime);
};
