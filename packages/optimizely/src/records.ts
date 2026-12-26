import type { Fields, Value } from "@ownside/core/values";

import type { Change } from "./project.js";

export interface Decision {
  error?: Error;
  experimentId: string | null;
  isLayerConcluded?: boolean;
  isLayerHoldback: boolean;
  layerId: string;
  reason?: string;
  variationId: string | null;
}
/** The same decision under the names that public events use. */
export type CampaignDecision = Omit<Decision, "isLayerHoldback" | "layerId"> & {
  campaignId: string;
  isCampaignHoldback: boolean;
};
export interface DecisionTicket {
  activationId?: string | null;
  audienceIds: string[];
  bucketingId?: string;
  globalHoldback?: number;
  pageId?: string | undefined;
  preferredVariationMap?: Record<string, string> | undefined;
}
/** A decision in the form that Optimizely stores under `layer_states`. */
export interface LayerState {
  decision: Decision;
  decisionActivationId?: string | null;
  decisionEventId?: string | null;
  decisionTicket: DecisionTicket;
  decisionTimestamp?: number;
  layerId: string;
  namespace?: string | undefined;
  pageId?: string | undefined;
  revision?: string | null;
  viewId?: string | undefined;
}
export interface BanditChoice {
  cmabUUID?: string;
  isTimeout?: boolean;
  stAbsoluteTimeout?: string;
  stSessionTimeout?: string;
  userAttributeHash?: string;
  variationId: string;
  visitorId?: string | null;
}
export type PerExperiment<Item> = Record<string, Record<string, Item>>;

export interface PageState {
  activationEventId: string | null;
  id: string;
  isActive: boolean | null;
  parsed: Fields;
  supplied: Fields;
}

/**
 * A stored visitor event, under the names of the stored format: name, type,
 * category, tags, revenue, time, session ID and session index.
 */
// oxlint-disable-next-line typescript/consistent-type-definitions -- Rules read events as plain records, which an interface is not.
export type BehaviorEvent = {
  c?: string;
  n: string;
  o?: Fields;
  r?: Value;
  s?: number;
  si?: number;
  t: number;
  y: string;
};
export interface BehaviorState {
  events: BehaviorEvent[];
  foreign: Record<string, BehaviorEvent[]>;
  foreignQueues: Record<string, BehaviorEvent[]>;
  last: BehaviorEvent | undefined;
  loaded: boolean;
  queue: BehaviorEvent[];
}

export interface WireDecision {
  campaign_id: string;
  experiment_id: string | null;
  is_campaign_holdback: boolean;
  metadata?: { cmab_uuid?: string };
  variation_id: string | null;
}
export interface WireEvent {
  entity_id: string | null | undefined;
  key?: string | undefined;
  properties?: Fields;
  quantity?: number;
  revenue?: number;
  tags?: Fields;
  timestamp: number;
  type: string;
  uuid: string;
  value?: number;
}
export interface Snapshot {
  decisions: WireDecision[];
  events: WireEvent[];
}
export interface Attribute {
  entity_id: string | null;
  key: string;
  type: string;
  value: Value;
}
export interface BatchVisitor {
  attributes: Attribute[];
  session_id: string;
  snapshots: Snapshot[];
  visitor_id: string | null;
}
export interface Batch {
  account_id: string;
  anonymize_ip?: boolean | undefined;
  client_name: string | null;
  client_version: string;
  enrich_decisions?: boolean;
  project_id: string;
  revision?: string;
  visitors: BatchVisitor[];
}
export interface TrackerState {
  batching: boolean;
  beacon: boolean;
  canSend: boolean;
  data: Batch | null;
  decisionEvents: WireEvent[];
  decisions: WireDecision[];
  dirty: boolean;
  internalHold: boolean;
  polling: boolean;
  previousBatches: Batch[];
}

export interface PendingEvent {
  data: { data: string | Fields; method: string; url: string };
  id: string;
  retryCount: number;
  timeStamp: number;
}

/** What the page before a redirect hands to the page after it. */
export interface Relay {
  accountId: string;
  activationId: string;
  clientName: string | null;
  clientVersion: string;
  decisionId: string;
  decisionTicketAudienceIds: string[];
  experimentId: string | null;
  experimentName: string | null;
  integrationSettings: Fields | null;
  integrationStringVersion: number | null;
  layerId: string;
  layerName: string | null;
  layerPolicy: string;
  namespace: string;
  pageId: string | null;
  projectId: string;
  referrer: string;
  revision: string;
  sessionId: string;
  timestamp: number;
  variationId: string | null;
  variationName: string | null;
  visitorId: string;
}

export interface ActionItem {
  changeSet: Change[];
  experimentId?: string;
  id: string;
  layerId: string;
  pageId?: string | undefined;
  type: "experiment" | "layer" | "variation";
  variationId?: string;
}
