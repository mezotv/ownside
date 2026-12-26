import { fieldsOf, listOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type {
  Batch,
  BatchVisitor,
  TrackerState,
  WireDecision,
  WireEvent,
} from "./records.js";
import type { Runtime } from "./runtime.js";
import { writeData } from "./visitor-data.js";

export const createTracker = (): TrackerState => ({
  batching: true,
  beacon: false,
  canSend: true,
  data: null,
  decisionEvents: [],
  decisions: [],
  dirty: false,
  internalHold: false,
  polling: false,
  previousBatches: [],
});

export const currentVisitor = ({
  data,
}: TrackerState): BatchVisitor | undefined => data?.visitors.at(-1);
export const openSnapshot = (tracker: TrackerState) => {
  currentVisitor(tracker)?.snapshots.push({
    decisions: [...tracker.decisions],
    events: tracker.decisionEvents,
  });
  tracker.decisionEvents = [];
};
/** Move decision events that no snapshot holds yet into a new one. */
export const closeSnapshot = (tracker: TrackerState) => {
  if (tracker.decisionEvents.length) {
    openSnapshot(tracker);
  }
};
export const hasEvents = (tracker: TrackerState) =>
  tracker.decisionEvents.length > 0 ||
  Boolean(tracker.data?.visitors.some(({ snapshots }) => snapshots.length));

/** Forget the current events and keep the visitor for the next ones. */
export const discardEvents = (tracker: TrackerState) => {
  const visitor = currentVisitor(tracker);
  if (tracker.data && visitor) {
    visitor.snapshots = [];
    tracker.data.visitors = [visitor];
  }
  tracker.dirty = true;
};

/** Save unsent events, so that the next page can send them. */
export const saveTracker = (runtime: Runtime) => {
  const { tracker } = runtime;
  if (!tracker.dirty) {
    return;
  }
  const { data, decisionEvents, decisions, previousBatches } = tracker;
  const unsent = hasEvents(tracker) || previousBatches.length > 0;
  const state = unsent
    ? { data: data ?? {}, decisionEvents, decisions, previousBatches }
    : {};
  writeData(runtime, "tracker_optimizely", JSON.stringify(state));
  tracker.dirty = false;
};

const rowsOf = <Row>(value: Value) => {
  const rows: object = listOf(value);
  // SAFETY: These lists were written by saveTracker or by the original.
  return rows as Row[];
};
const batchOf = (value: Value) => {
  const batch: object = fieldsOf(value);
  // SAFETY: An account ID marks a batch that was saved in full.
  return "account_id" in batch ? (batch as Batch) : null;
};
/** Resume the events that the previous page could not send. */
export const loadTracker = (runtime: Runtime, value: Value) => {
  const { tracker } = runtime;
  const stored = fieldsOf(value);
  if (!value) {
    return;
  }
  const data = fieldsOf(stored["data"]);
  if (tracker.data && Object.keys(data).length) {
    closeSnapshot(tracker);
    tracker.previousBatches.push(structuredClone(tracker.data));
  }
  tracker.data = batchOf(data);
  tracker.decisions = rowsOf<WireDecision>(stored["decisions"]);
  tracker.decisionEvents = rowsOf<WireEvent>(stored["decisionEvents"]);
  tracker.previousBatches.push(...rowsOf<Batch>(stored["previousBatches"]));
};
