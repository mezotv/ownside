import { isCallable } from "@ownside/core/callable";
import { canCompress, gzip } from "@ownside/replay/compress";

import type { Clock } from "./clock.js";
import { Fault, Kind, Limit, Metric } from "./codes.js";
import type { Entry } from "./codes.js";
import { createTimer } from "./context.js";
import type { Context } from "./context.js";
import { createDelivery } from "./delivery.js";
import type { DeliveryParts } from "./delivery.js";
import type { Tally } from "./tally.js";

export const version = "0.8.78";
const megabyte = 1_048_576;
const playbackLimit = 10 * megabyte;
const beaconLimit = 65_536;
const longestRun = 7_200_000;
const layoutKinds = new Set<number>([
  Kind.Animation,
  Kind.CustomElement,
  Kind.Discover,
  Kind.Mutation,
  Kind.Sheet,
  Kind.SheetAdoption,
  Kind.Snapshot,
  Kind.SnapshotStyle,
]);

export interface Identity {
  pageNum: number;
  projectId: string;
  sessionId: string;
  userId: string;
}
/** What a run adds once its recorders exist. */
export interface UploadHooks {
  measure?: Context["measure"];
  onAttempt?: DeliveryParts["onAttempt"];
  onFault?: (code: number) => void;
  /** Called whenever an upload is planned by an event other than a ping. */
  onPlan?: () => void;
  onReply?: (text: string) => void;
  /** Add the summaries that belong to every upload. */
  prepare?: (end: number) => void;
}
interface Parts extends Omit<
  DeliveryParts,
  "measure" | "onAttempt" | "onReply"
> {
  address: () => string;
  clock: Clock;
  hooks: UploadHooks;
  identity: Identity;
  tally: Tally;
}

const compress = async (payload: string) => {
  try {
    return canCompress() ? await gzip(payload) : undefined;
  } catch {
    // The server also accepts plain JSON.
  }
};

/** Collect events and deliver them in numbered uploads. */
export const createUploader = (parts: Parts) => {
  const { clock, hooks, identity, settings, signal, tally } = parts;
  const delivery = createDelivery({
    ...parts,
    measure: (task) => hooks.measure?.(task),
    onAttempt: (...attempt) => hooks.onAttempt?.(...attempt),
    onReply: (text) => hooks.onReply?.(text),
  });
  const timer = createTimer(signal);
  let analysis: string[] = [];
  let playback: string[] = [];
  let playbackSize = 0;
  let discoverSize = 0;
  let overBudget = false;
  let sequence = 0;
  let planned = 0;
  let span = { duration: 0, start: 0 };

  const interval = () => {
    if (isCallable(settings.upload)) {
      return settings.delay;
    }
    const wait =
      !settings.lean && discoverSize > 0 ? 100 : sequence * settings.delay;
    return Math.max(Math.min(wait, 30_000), 100);
  };
  const envelope = (last: boolean) => {
    const start = span.start + span.duration;
    span = { duration: clock() - start, start };
    sequence += 1;
    return JSON.stringify([
      version,
      sequence,
      span.start,
      span.duration,
      identity.projectId,
      identity.userId,
      identity.sessionId,
      identity.pageNum,
      last && "sendBeacon" in navigator ? 1 : 0,
      last ? 1 : 0,
      0,
      parts.address(),
    ]);
  };
  const deliver = async (last: boolean) => {
    timer.clear();
    const includesPlayback =
      !settings.lean &&
      playbackSize > 0 &&
      (playbackSize < megabyte || sequence > 0);
    if (includesPlayback) {
      tally.max(Metric.Playback, 1);
    }
    hooks.prepare?.(span.start + span.duration);
    const head = envelope(last);
    const number = sequence;
    const events = `[${analysis.join(",")}]`;
    analysis = [];
    let layout = "";
    if (includesPlayback) {
      layout = `[${playback.join(",")}]`;
      playback = [];
      playbackSize = 0;
      discoverSize = 0;
      overBudget = false;
    }
    if (last && head.length + events.length + layout.length > beaconLimit) {
      layout = "";
    }
    const payload = `{"e":${head},"a":${events}${layout && `,"p":${layout}`}}`;
    // The page may be closing, so the last upload cannot wait for compression.
    const compressed = last ? undefined : await compress(payload);
    if (!parts.permission.aborted) {
      tally.add(Metric.Bytes, compressed?.length ?? payload.length);
      delivery.post({ compressed, data: payload, last, sequence: number });
    }
  };

  const checkLimits = () => {
    if (playbackSize > playbackLimit || clock() > longestRun) {
      parts.onLimit(Limit.Time);
    } else if (identity.pageNum >= 128) {
      parts.onLimit(Limit.Page);
    } else if (sequence >= 128) {
      parts.onLimit(Limit.Payload);
    }
  };
  const emit = (entry: Entry, plan = true) => {
    if (signal.aborted) {
      return;
    }
    const now = clock();
    const [, kind] = entry;
    const text = JSON.stringify(entry);
    if (!settings.lean) {
      overBudget = false;
    } else if (!overBudget && playbackSize + text.length > playbackLimit) {
      hooks.onFault?.(Fault.Budget);
      overBudget = true;
    }
    if (!layoutKinds.has(kind)) {
      analysis.push(text);
    } else if (!overBudget) {
      discoverSize += kind === Kind.Discover ? text.length : 0;
      playbackSize += text.length;
      playback.push(text);
    }
    tally.count(Metric.EventCount);
    const wait = interval();
    // A sleeping computer can leave a timer behind.
    if (now - planned > 2 * wait) {
      timer.clear();
    }
    if (plan && !timer.pending) {
      if (kind !== Kind.Ping) {
        hooks.onPlan?.();
      }
      timer.set(wait, () => hooks.measure?.(() => deliver(false)));
      planned = now;
      checkLimits();
    }
  };

  return {
    emit,
    /** Send the final upload while the page may be closing. */
    finish() {
      deliver(true);
    },
    /** Send what is waiting now, without ending the run. */
    flush: () => deliver(false),
  };
};
export type Uploader = ReturnType<typeof createUploader>;
