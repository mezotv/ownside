import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { gzipOrText } from "@ownside/replay/compress";
import { consolePlugin } from "@ownside/replay/console-plugin";
import { receiveFrames, sendToParent } from "@ownside/replay/frames";
import { networkPlugin } from "@ownside/replay/network-plugin";
import { EventType, IncrementalSource } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";
import { record } from "@ownside/replay/record";
import type { RecorderPlugin, Recording } from "@ownside/replay/record";

import type { Consent } from "./consent.js";
import { currentUrl, redact } from "./environment.js";
import { createMasks } from "./masking.js";
import { libraryVersion } from "./options.js";
import type { MixpanelConfig } from "./options.js";
import { ReplayQueue } from "./replay-queue.js";
import type { Delivery } from "./replay-queue.js";

export interface RecordingHost {
  readonly config: MixpanelConfig;
  readonly consent: Consent;
  /** Origins that share a recording, and whether this page is the frame. */
  frames: () => { isInside: boolean; origins: string[] };
  endpoint: () => string;
  property: (name: string) => Value;
  report: (error: Error | string, cause?: Error) => void;
  tabId: () => string | null;
}
/** What a later page in the same tab needs to continue a recording. */
export interface RecordingState {
  batchStartUrl: string | null;
  idleExpires: number | null;
  lastEventTimestamp: number | null;
  maxExpires: number | null;
  replayId: string;
  replayStartTime: number | null;
  replayStartUrl: string | null;
  seqNo: number;
  tabId: string | null;
}
interface RecordingEvents {
  /** A batch was delivered or refused. */
  onBatch: () => void;
  /** The visitor was idle, or the recording reached its longest duration. */
  onEnd: () => void;
}
const longestRecording = 86_400_000;
const longestMinimum = 8000;
const interactions = new Set<number>([
  IncrementalSource.MouseMove,
  IncrementalSource.MouseInteraction,
  IncrementalSource.Scroll,
  IncrementalSource.ViewportResize,
  IncrementalSource.Input,
  IncrementalSource.TouchMove,
  IncrementalSource.MediaInteraction,
  IncrementalSource.Drag,
  IncrementalSource.Selection,
]);
const isInteraction = (event: ReplayEvent) =>
  event.type === EventType.IncrementalSnapshot &&
  interactions.has(event.data.source);

export const isExpired = ({ idleExpires, maxExpires }: RecordingState) =>
  Date.now() > (maxExpires ?? 0) || Date.now() > (idleExpires ?? 0);

/** The name under which the events of a recording wait. */
export const recordingKey = (
  { name, token }: { name: string; token: string },
  replayId: string
) => `__mprec_${name}_${token}_${replayId}`;

/** The replay ID in such a name, when it belongs to the project. */
export const replayIdOf = (key: string, token: string) => {
  const end = key.lastIndexOf("_");
  return key.startsWith("__mprec_") && key.slice(0, end).endsWith(`_${token}`)
    ? key.slice(end + 1)
    : undefined;
};

/** One session replay. It can stop and resume, also on a later page. */
export class ReplayRecording {
  readonly state: RecordingState;
  readonly #events: RecordingEvents;
  readonly #host: RecordingHost;
  readonly #lifetime: AbortSignal;
  readonly #queue: ReplayQueue;
  #identity: Fields | undefined;
  #minimumSince: number | undefined;
  #postponed = false;
  #recording: Recording | undefined;
  #timers: AbortController | undefined;

  constructor(
    host: RecordingHost,
    events: RecordingEvents,
    lifetime: AbortSignal,
    earlier?: RecordingState
  ) {
    this.#host = host;
    this.#events = events;
    this.#lifetime = lifetime;
    this.state = {
      batchStartUrl: null,
      idleExpires: null,
      lastEventTimestamp: null,
      maxExpires: null,
      replayId: randomId(),
      replayStartTime: null,
      replayStartUrl: null,
      seqNo: 0,
      ...earlier,
      tabId: host.tabId(),
    };
    this.#queue = new ReplayQueue(
      recordingKey(host.config, this.state.replayId),
      {
        mayStore: () => host.consent.canPersist,
        report: (message) => host.report(message),
        send: (batch) => this.#send(batch),
        signal: lifetime,
      }
    );
  }

  get isRunning() {
    return this.#recording !== undefined;
  }
  get #minimum() {
    return Math.min(this.#host.config.record_min_ms, longestMinimum);
  }

  #extend(timers: AbortSignal) {
    const { record_idle_timeout_ms: timeout } = this.#host.config;
    this.state.idleExpires = Date.now() + timeout;
    return later(timers, timeout, this.#events.onEnd);
  }

  /** Record this page. A held recording sends nothing before the visitor interacts. */
  start(isHeld = false) {
    if (this.#recording) {
      return;
    }
    const { config } = this.#host;
    const { state } = this;
    const queue = this.#queue;
    const now = Date.now();
    state.maxExpires ??= now + Math.min(config.record_max_ms, longestRecording);
    if (!state.replayStartTime) {
      state.replayStartTime = now;
      state.batchStartUrl = currentUrl();
      state.replayStartUrl = currentUrl();
    }
    this.#identity = undefined;
    if (isHeld || this.#minimum > 0) {
      queue.stop();
      this.#minimumSince = undefined;
    } else {
      queue.start();
    }
    const timers = new AbortController();
    this.#timers = timers;
    const lifetime = AbortSignal.any([timers.signal, this.#lifetime]);
    let cancelIdle = this.#extend(lifetime);
    const plugins: RecorderPlugin[] = [];
    if (config.record_network) {
      const network = config.record_network_options;
      plugins.push(
        networkPlugin({
          ignore: network.ignoreRequestFn,
          ignoreUrls: [
            ...(network.ignoreRequestUrls ?? []),
            config.api_routes.record,
          ],
          initiatorTypes: network.initiatorTypes,
          name: "rrweb/network@1.mp",
          recordBodyUrls: network.recordBodyUrls,
          recordHeaders: network.recordHeaders,
          recordInitialRequests: network.recordInitialRequests,
          sanitizeUrl: redact,
        })
      );
    }
    if (config.record_console) {
      plugins.push(consolePlugin({ depth: 2, keys: 50, length: 1000 }));
    }
    const { isInside, origins } = this.#host.frames();
    const forward = isInside ? sendToParent(origins) : undefined;
    const emit = (event: ReplayEvent) => {
      if (event.type === EventType.Meta) {
        event.data.href = redact(event.data.href);
      }
      if (forward) {
        // The page around this frame adds these events to its own recording.
        forward(event);
        return;
      }
      if (state.idleExpires && state.idleExpires < event.timestamp) {
        this.#events.onEnd();
        return;
      }
      this.#minimumSince ??= event.timestamp;
      if (isInteraction(event)) {
        if (
          queue.stopped &&
          event.timestamp - this.#minimumSince >= this.#minimum
        ) {
          queue.start();
        }
        cancelIdle();
        cancelIdle = this.#extend(lifetime);
      }
      queue.add(event);
      state.lastEventTimestamp = Math.max(
        state.lastEventTimestamp ?? 0,
        event.timestamp
      );
    };
    try {
      this.#recording = record({
        blockClass: config.record_block_class,
        blockSelector: config.record_block_selector || null,
        canvas: { fps: 15 },
        changesFirst: false,
        collectFonts: config.record_collect_fonts,
        dataURLOptions: { quality: 0.6, type: "image/webp" },
        emit,
        layout: "rrweb",
        onError: (error) =>
          this.#host.report("Unexpected error while recording", error),
        plugins,
        recordCanvas: config.record_canvas,
        ...createMasks(config, (message) => this.#host.report(message)),
      });
    } catch (error) {
      this.#host.report(
        "The recorder could not start",
        error instanceof Error ? error : undefined
      );
      this.stop();
      return;
    }
    if (origins.length > 0) {
      const stop = receiveFrames({
        emit,
        isBlocked: this.#recording.isBlocked,
        mirror: this.#recording.mirror,
        origins,
      });
      lifetime.addEventListener("abort", stop, { once: true });
    }
    later(lifetime, state.maxExpires - now, this.#events.onEnd);
  }

  /** Stop recording. A recording that was still held back is always forgotten. */
  async stop(rest: "forget" | "keep" | "send" = "send") {
    this.#identity = this.#visitor();
    this.#recording?.stop();
    this.#recording = undefined;
    this.#timers?.abort();
    const isHeld = this.#queue.stopped;
    this.#queue.stop();
    if (isHeld || rest === "forget") {
      await this.#queue.clear();
    } else if (rest === "send") {
      await this.#queue.flush();
    }
    await this.#queue.close();
  }

  /** Send or forget what an ended page left behind. False if the next page has to. */
  async finish() {
    const { lastEventTimestamp, replayStartTime } = this.state;
    const end = lastEventTimestamp ?? Date.now();
    const duration = replayStartTime === null ? 0 : end - replayStartTime;
    if (duration >= this.#minimum) {
      await this.#queue.flush();
    }
    if (!this.#postponed) {
      await this.#queue.clear();
    }
    await this.#queue.close();
    return !this.#postponed;
  }

  #visitor() {
    if (this.#identity) {
      return this.#identity;
    }
    const identity: Fields = {
      distinct_id: String(this.#host.property("distinct_id")),
    };
    for (const name of ["$device_id", "$user_id"]) {
      const value = this.#host.property(name);
      if (value) {
        identity[name] = value;
      }
    }
    return identity;
  }

  async #send(events: ReplayEvent[]): Promise<Delivery> {
    const { config, consent } = this.#host;
    if (!consent.canTrack) {
      this.stop();
      return { error: "The visitor opted out" };
    }
    const { state } = this;
    const times = events.map(({ timestamp }) => timestamp);
    const first = Math.min(...times);
    if (state.seqNo === 0) {
      if (!events.some(({ type }) => type === EventType.FullSnapshot)) {
        this.#host.report("The first batch has no full snapshot");
        this.stop("keep");
        return { error: "Nothing to show" };
      }
      state.replayStartTime = first;
    }
    const start = state.replayStartTime ?? first;
    const { body, encoding } = await gzipOrText(JSON.stringify(events));
    if (this.#lifetime.aborted || !consent.canTrack) {
      this.#postponed = true;
      return { postponed: true };
    }
    const query = new URLSearchParams();
    const params: Fields = {
      $current_url: state.batchStartUrl,
      $lib_version: libraryVersion,
      batch_start_time: first / 1000,
      mp_lib: "web",
      replay_id: state.replayId,
      replay_length_ms: Math.max(...times) - start,
      replay_start_time: start / 1000,
      replay_start_url: state.replayStartUrl,
      seq: state.seqNo,
      ...this.#visitor(),
      format: encoding ?? "body",
    };
    for (const [name, value] of Object.entries(params)) {
      query.set(name, String(value));
    }
    try {
      const response = await fetch(`${this.#host.endpoint()}?${query}`, {
        body,
        headers: {
          Authorization: `Basic ${btoa(`${config.token}:`)}`,
          "Content-Type": "application/octet-stream",
        },
        method: "POST",
      });
      await response.json();
      if (response.status === 200) {
        state.seqNo += 1;
        state.batchStartUrl = currentUrl();
      }
      this.#events.onBatch();
      return {
        retryAfter: response.headers.get("Retry-After"),
        status: response.status,
      };
    } catch (error) {
      this.#host.report(`The recording request failed: ${String(error)}`);
      return { status: error instanceof SyntaxError ? undefined : 0 };
    }
  }
}

/** Read the saved state of a recording. */
export const readState = (stored: Fields): RecordingState | undefined => {
  const { replayId } = stored;
  if (!isText(replayId)) {
    return;
  }
  const text = (name: string) => {
    const value = stored[name];
    return isText(value) ? value : null;
  };
  const time = (name: string) => {
    const value = stored[name];
    return isNumber(value) ? value : null;
  };
  return {
    batchStartUrl: text("batchStartUrl"),
    idleExpires: time("idleExpires"),
    lastEventTimestamp: time("lastEventTimestamp"),
    maxExpires: time("maxExpires"),
    replayId,
    replayStartTime: time("replayStartTime"),
    replayStartUrl: text("replayStartUrl"),
    seqNo: time("seqNo") ?? 0,
    tabId: text("tabId"),
  };
};
