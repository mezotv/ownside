import {
  answerSnapshotRequests,
  receiveFrames,
  requestSnapshots,
  sendToParent,
} from "@ownside/replay/frames";
import { createPrivacy } from "@ownside/replay/privacy";
import { EventType } from "@ownside/replay/protocol";
import type { Json, ReplayEvent } from "@ownside/replay/protocol";
import { record } from "@ownside/replay/record";
import type { Recording } from "@ownside/replay/record";

import { libraryVersion } from "./config.js";
import type { Engine } from "./engine.js";
import { pageUrl } from "./page-properties.js";
import { stored } from "./property-names.js";
import {
  addTo,
  bufferLimit,
  bufferTimes,
  emptyBuffer,
  sinceLastPage,
  splitBuffer,
  storeBuffer,
  takeBuffer,
  wouldOverflow,
} from "./replay-buffer.js";
import type { ReplayBuffer } from "./replay-buffer.js";
import type { ReplayStatus, Triggers } from "./replay-conditions.js";
import {
  changesPage,
  encodeEvent,
  encodeNow,
  isInteraction,
  needsCompression,
  shortenConsole,
} from "./replay-events.js";
import type { EncodedEvent } from "./replay-events.js";
import { isInForeignPage, readOrigins } from "./replay-frames.js";
import { watchJsonLd } from "./replay-json-ld.js";
import type { JsonLdWatch } from "./replay-json-ld.js";
import { MutationLimit } from "./replay-mutations.js";
import {
  describeOptions,
  recordingOptions,
  replayUrl,
} from "./replay-options.js";
import type { ReplaySettings } from "./replay-settings.js";
import type { Override, ReplayStart } from "./replay-start.js";
import {
  createTriggers,
  matchesBlocklist,
  minimumReached,
  startReason,
} from "./replay-triggers.js";
import type { SessionChange } from "./session.js";
import { maskUrl, parseUrl, withoutHash } from "./urls.js";
import {
  listOf,
  numberOf,
  parseJson,
  recordOf,
  stringify,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

const flushDelay = 2000;
const snapshotInterval = 300_000;
const jsonLdTag = "$json_ld";
const pendingInterval = 60_000;
const flushedSize = stored.replaySize;
const firstSnapshot = "$debug_first_full_snapshot_timestamp";
const pendingConditions = "$sdk_debug_replay_pending_trigger_conditions";
const markers = new Set([
  "$session_ending",
  "$session_starting",
  "sessionIdle",
]);

/** Options that a recording must not hold. */
const privateOptions = new Set([
  "identity_claims",
  "identity_distinct_id",
  "identity_hash",
  "segment",
]);

type HoldReason =
  | "no_interaction_since_recording_started"
  | "no_interaction_since_session_rotated";
interface Waiting {
  event: ReplayEvent;
  sessionId: string;
  windowId: string;
  done: boolean;
}

const isMarker = (event: ReplayEvent) =>
  event.type === EventType.Custom && markers.has(event.data.tag);
const markerTime = (tag: string, payload: Properties) => {
  if (tag === "sessionIdle") {
    return Number(payload.lastActivityTimestamp) + Number(payload.threshold);
  }
  return tag === "$session_ending"
    ? numberOf(payload.lastActivityTimestamp)
    : undefined;
};
/** Markers describe a session that may no longer be the current one. */
const markerTarget = (event: ReplayEvent) => {
  if (event.type !== EventType.Custom || !isMarker(event)) {
    return {};
  }
  // SAFETY: JSON values are a subset of the values that this helper reads.
  const payload = recordOf(event.data.payload as Properties);
  return {
    sessionId: textOf(
      payload.currentSessionId ?? payload.nextSessionId ?? payload.sessionId
    ),
    time: markerTime(event.data.tag, payload),
    windowId: textOf(
      payload.currentWindowId ?? payload.nextWindowId ?? payload.windowId
    ),
  };
};

/** Record one tab: decide what to keep, buffer it and send it in parts. */
export class ReplayRecorder {
  readonly #engine: Engine;
  readonly #readSettings: () => ReplaySettings | undefined;
  #settings: ReplaySettings | undefined;
  #recording: Recording | undefined;
  #triggers: Triggers | undefined;
  #limit: MutationLimit | undefined;
  #lifetime = new AbortController();
  #stops: (() => void)[] = [];
  /** Notes and snapshots that were asked for before the recorder ran. */
  #early: (() => void)[] | undefined;
  #sessionId = "";
  #windowId = "";
  #sessionStart = 0;
  #buffer: ReplayBuffer = emptyBuffer("", "");
  /** A buffer that was held back when recording stopped, kept for a restart. */
  #kept: { buffer: ReplayBuffer; person: string } | undefined;
  #waiting: Waiting[] = [];
  #idle: boolean | "unknown" = "unknown";
  #lastActivity = Date.now();
  /** Nothing is sent before the visitor interacts with the page. */
  #hold: HoldReason | undefined;
  /** Leaving a page that was seen also ends the hold. */
  #sendsOnLeave = false;
  #overflowed = false;
  #interacted = false;
  #missed = 0;
  #blocked = false;
  #failed = false;
  #rotating = false;
  #delivered = false;
  #wasVisible = document.visibilityState === "visible";
  #hasSnapshot: string | undefined;
  #requested: string | undefined;
  #pageHref: string | undefined;
  #lastUrl = "";
  #jsonLd: JsonLdWatch | undefined;
  /** Whether the recording holds an event, which has to come before the page's data. */
  #jsonLdReady = false;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #snapshotTimer: ReturnType<typeof setInterval> | undefined;

  constructor(engine: Engine, readSettings: () => ReplaySettings | undefined) {
    this.#engine = engine;
    this.#readSettings = readSettings;
  }

  get started() {
    return this.#recording !== undefined;
  }
  get status(): ReplayStatus {
    if (this.#failed) {
      return "rrweb_error";
    }
    if (this.#blocked) {
      return "paused";
    }
    return this.#triggers?.status ?? "disabled";
  }
  get details(): Properties {
    const details: Properties = {
      $recording_status: this.status,
      $sdk_debug_replay_flush_hold_reason: this.#hold,
      $sdk_debug_replay_flushed_size: this.#flushed,
      $sdk_debug_replay_internal_buffer_length: this.#buffer.data.length,
      $sdk_debug_replay_internal_buffer_size: this.#buffer.size,
      $sdk_debug_replay_rrweb_error: this.#failed,
      $sdk_debug_rrweb_attached: this.started,
      $sdk_debug_rrweb_start_attempted: true,
      $sdk_debug_session_start: this.#sessionStart,
    };
    return details;
  }
  get #flushed() {
    const saved = recordOf(this.#engine.persistence.get(flushedSize));
    return saved.sessionId === this.#sessionId
      ? (numberOf(saved.size) ?? 0)
      : 0;
  }
  get #page() {
    return this.#engine.config.session_recording;
  }
  /** A buffer could hold choices that the page wants masked by then. */
  get #mayStore() {
    return (
      this.#engine.config.persistence !== "memory" &&
      !this.#page.selectMaskingFn
    );
  }
  get #allowed() {
    return (
      !this.#engine.config.disable_session_recording &&
      !this.#engine.consent.optedOut
    );
  }

  start(reason?: string, pending?: ReplayStart) {
    const { session } = this.#engine;
    const settings = this.#readSettings();
    if (!session || !settings || this.started) {
      return;
    }
    this.#settings = settings;
    const holds = this.#idle !== false && !this.#interacted;
    this.#hold = holds ? "no_interaction_since_recording_started" : undefined;
    this.#sendsOnLeave = holds;
    this.#interacted = false;
    this.#overflowed = false;
    const current = session.check();
    this.#sessionId = current.sessionId;
    this.#windowId = current.windowId;
    this.#sessionStart = current.sessionStartTimestamp;
    this.#restoreBuffer();
    this.#early = [];
    this.#engine.persistence.unregister(firstSnapshot);
    let startedByTrigger = false;
    this.#triggers = createTriggers({
      engine: this.#engine,
      hooks: {
        activated: (kind) => this.#onActivated(kind === "event"),
        noted: (tag, payload) => this.custom(tag, payload),
        started: (why, details) => {
          // Forced overrides run before the recorder exists and still need its initialization marker.
          startedByTrigger = this.started;
          this.#noteStart(why, details);
        },
      },
      sessionId: () => this.#sessionId,
      settings,
    });
    const currentStart =
      pending?.sessionId === this.#sessionId ? pending : undefined;
    if (currentStart) {
      for (const kind of ["sampling", "flag", "event", "url"] as const) {
        if (currentStart.overrides.has(kind)) {
          this.force(kind);
        }
      }
    }
    this.#triggers.decide(this.#sessionId);
    this.#lifetime = new AbortController();
    // A session that is not sampled is watched too, because the next one may be.
    this.#record(settings, currentStart);
    if (!this.started) {
      return;
    }
    this.#listen();
    if (this.status === "active" && !startedByTrigger) {
      this.#noteStart(reason ?? "recording_initialized");
    }
  }
  #record(settings: ReplaySettings, pending: ReplayStart | undefined) {
    this.#limit ??= new MutationLimit(
      this.#page,
      this.#interval > 0 ? this.#interval : snapshotInterval,
      {
        find: (id) => this.#recording?.mirror.node(id) ?? null,
        idOf: (node) => this.#recording?.mirror.id(node) ?? -1,
        limited: (id) =>
          this.log(
            `[SessionRecording] Too many mutations on node '${id}'. Rate limiting. This could be due to SVG animations or something similar`,
            "warn"
          ),
        oversized: () =>
          this.log(
            "[SessionRecording] Dropped an oversized DOM mutation to keep the recording playable. The recording will resync with a full snapshot.",
            "warn"
          ),
        snapshot: () => this.#snapshot(),
      }
    );
    const options = recordingOptions(this.#engine, settings);
    const joins = this.#page.recordCrossOriginIframes === true;
    const forward =
      joins && isInForeignPage() ? this.#createForward() : undefined;
    try {
      const early: ReplayEvent[] = [];
      let ready = false;
      const recording = record({
        ...options,
        emit: (event, isCheckout) => {
          if (forward) {
            forward(event, isCheckout);
          } else if (ready) {
            this.#onEvent(event);
          } else {
            early.push(event);
          }
        },
        onError: (error) =>
          this.#engine.log.warn("Session replay failed", String(error)),
      });
      this.#recording = recording;
      this.#failed = false;
      // An earlier event can release the interaction hold before the initial URL matches.
      if (pending) {
        this.#triggers?.onPending(pending);
      }
      ready = true;
      for (const event of early) {
        this.#onEvent(event);
      }
      const waiting = this.#early ?? [];
      this.#early = undefined;
      for (const task of waiting) {
        task();
      }
      if (joins) {
        this.#stops.push(answerSnapshotRequests(() => recording.snapshot()));
        this.#receiveFrames(recording, forward);
      }
      if (this.#page.captureJsonLd) {
        this.#watchJsonLd(options);
      }
      this.#describe(options);
    } catch (error) {
      this.#failed = true;
      this.#engine.log.error("Session replay did not start", String(error));
    }
  }
  /** Pass the recording to the page around this one, if the site trusts it. */
  #createForward() {
    const { consent, log } = this.#engine;
    const send = sendToParent(
      readOrigins(this.#page, "allowedParentOrigins", log)
    );
    return (event: ReplayEvent, isCheckout = false) => {
      if (consent.optedOut) {
        return;
      }
      if (event.type !== EventType.Meta) {
        send(event, isCheckout);
        return;
      }
      const href = this.#clean(event.data.href);
      if (href !== undefined) {
        send({ ...event, data: { ...event.data, href } }, isCheckout);
      }
    };
  }
  #receiveFrames(
    { isBlocked, mirror }: Recording,
    forward: ((event: ReplayEvent) => void) | undefined
  ) {
    // Most frames hold no other frames, so only a list that is there gets checked.
    const isListed = this.#page.allowedFrameOrigins !== undefined;
    if (forward && !isListed) {
      return;
    }
    const origins = readOrigins(
      this.#page,
      "allowedFrameOrigins",
      this.#engine.log
    );
    if (origins.length > 0) {
      this.#stops.push(
        receiveFrames({
          emit: forward ?? ((event) => this.#onEvent(event)),
          isBlocked,
          mirror,
          origins,
        })
      );
    }
  }
  #watchJsonLd(options: ReturnType<typeof recordingOptions>) {
    const privacy = createPrivacy(options);
    const { mirror } = this.#recording ?? {};
    const watch = watchJsonLd({
      cleanUrl: (url) => this.#clean(url),
      hasElement: (id) => {
        const element = document.querySelector(`#${CSS.escape(id)}`);
        return (
          element !== null &&
          !options.maskAttributeFn &&
          !(element instanceof HTMLScriptElement) &&
          !privacy.blockedTree(element) &&
          mirror?.has(element) === true
        );
      },
      isHidden: (script) =>
        privacy.blockedTree(script) || privacy.maskedTextTree(script),
      send: (value) => this.#sendJsonLd(value),
      state: () => {
        if (!this.#page.captureJsonLd || this.#blocked) {
          return "remember";
        }
        return this.#jsonLdReady && this.#idle !== true ? "send" : "wait";
      },
    });
    this.#jsonLd = watch;
    this.#stops.push(() => {
      watch.stop();
      this.#jsonLd = undefined;
      this.#jsonLdReady = false;
    });
  }
  #sendJsonLd(value: Value) {
    // SAFETY: This value was read from JSON text.
    this.#recording?.custom(jsonLdTag, value as Json);
    return this.#recording !== undefined;
  }
  /** Read the page's data after the events that are being handled. */
  #scanJsonLd(repeat = false) {
    queueMicrotask(() => this.#jsonLd?.scan(repeat));
  }

  /** Tell PostHog which settings produced this recording. */
  #describe(options: ReturnType<typeof recordingOptions>) {
    const { config, persistence } = this.#engine;
    this.custom(
      "$remote_config_received",
      recordOf(persistence.get(stored.replayConfig))
    );
    this.custom("$session_options", {
      activePlugins: options.plugins.map(({ name }) => name),
      sessionRecordingOptions: describeOptions(config, options),
    });
    // Encoding as JSON leaves out the functions that options may hold.
    const shown = Object.entries(config).filter(
      ([name]) => !privateOptions.has(name)
    );
    this.custom("$posthog_config", { config: Object.fromEntries(shown) });
  }
  #listen() {
    const { signal } = this.#lifetime;
    const leave = () => this.#onLeave();
    window.addEventListener("beforeunload", leave, { signal });
    window.addEventListener("pagehide", leave, { signal });
    for (const state of ["offline", "online"] as const) {
      window.addEventListener(
        state,
        () => this.custom(`browser ${state}`, {}),
        {
          signal,
        }
      );
    }
    document.addEventListener(
      "visibilitychange",
      () => {
        const { visibilityState: state } = document;
        this.#wasVisible ||= state === "visible";
        if (state === "visible" || this.#engine.session?.peek()) {
          this.custom(`window ${state}`, {});
        }
      },
      { signal }
    );
    const { events, session } = this.#engine;
    this.#stops.push(
      events.on("captured", ({ event, properties }) => {
        this.#triggers?.onEvent(event, properties);
        if (event === "$pageview") {
          const href = this.#clean(String(properties.$current_url ?? ""));
          if (href) {
            this.custom("$pageview", { href });
          }
        }
      })
    );
    if (session) {
      this.#stops.push(
        session.onChange((id, windowId, change) =>
          this.#onSession(id, windowId, change)
        ),
        session.onIdleReset(() => this.#onIdleReset())
      );
    }
  }
  /** The session ended while the page was idle. Wait for the next one. */
  #onIdleReset() {
    this.#triggers?.forget();
    this.#idle = "unknown";
    this.stop();
    const stop = this.#engine.session?.onChange((id, windowId, change) => {
      if (change) {
        stop?.();
        this.#onSession(id, windowId, change);
      }
    });
    if (stop) {
      this.#stops.push(stop);
    }
  }

  #noteStart(reason: string, details: Properties = {}) {
    this.#engine.registerForSession({ [startReason]: reason });
    if (reason !== "session_id_changed") {
      this.custom("$recording_started", { reason, ...details });
    }
  }
  #onActivated(byEvent: boolean) {
    if (byEvent) {
      this.#release();
    }
    if (!this.#blocked && ["active", "sampled"].includes(this.status)) {
      this.#scheduleSnapshots();
    }
    if (byEvent || this.started) {
      this.flush();
    }
  }
  /** The visitor did something, so the recording is worth sending. */
  #release() {
    if (!this.started) {
      this.#interacted = true;
    }
    if (!this.#hold) {
      return;
    }
    this.#hold = undefined;
    this.#sendsOnLeave = false;
    if (this.#overflowed) {
      this.#overflowed = false;
      this.#snapshot();
    }
    this.#scheduleFlush();
  }
  force(kind: Override) {
    if (kind === "sampling" || kind === "flag") {
      this.#snapshot();
    }
    this.#release();
    this.#triggers?.force(kind);
  }

  #clean(url: string) {
    const { config } = this.#engine;
    const shown = config.disable_capture_url_hashes ? withoutHash(url) : url;
    return replayUrl(this.#engine, maskUrl(shown, config));
  }
  #checkUrl() {
    const url = pageUrl(this.#engine.config);
    if (!this.#settings || url === this.#lastUrl) {
      return;
    }
    this.#lastUrl = url;
    const blocked = matchesBlocklist(url, this.#settings);
    if (blocked && !this.#blocked) {
      this.#blocked = true;
      this.#jsonLd?.scan();
      clearInterval(this.#snapshotTimer);
      this.custom("recording paused", { reason: "url blocker" });
    } else if (!blocked && this.#blocked) {
      this.#jsonLd?.scan();
      this.#blocked = false;
      this.#snapshot();
      this.#scanJsonLd();
      this.#scheduleSnapshots();
      this.custom("recording resumed", { reason: "left blocked url" });
    }
    this.#triggers?.onUrl(url);
  }
  /** Note a new address when the page does not report page views. */
  #noteAddress(event: ReplayEvent) {
    if (event.type === EventType.Meta) {
      this.#pageHref = this.#clean(event.data.href);
      return this.#pageHref === undefined
        ? undefined
        : { ...event, data: { ...event.data, href: this.#pageHref } };
    }
    if (!this.#engine.config.capture_pageview) {
      const href = this.#clean(
        location.origin + location.pathname + location.search
      );
      if (href !== undefined && href !== this.#pageHref) {
        this.#pageHref = href;
        this.custom("$url_changed", { href });
      }
    }
    return event;
  }

  #onEvent(given: ReplayEvent) {
    if (!this.#engine.session || this.#engine.consent.optedOut) {
      return;
    }
    const noted = this.#noteAddress(given);
    if (!noted) {
      return;
    }
    this.#checkUrl();
    const paused =
      noted.type === EventType.Custom && noted.data.tag === "recording paused";
    if (this.#blocked && !paused) {
      return;
    }
    const isSnapshot = noted.type === EventType.FullSnapshot;
    const replaced = isSnapshot && this.#triggers?.pending === true;
    if (isSnapshot) {
      this.#onSnapshot(noted.timestamp);
    }
    const limited = this.#limit?.apply(noted);
    if (!limited) {
      this.#missed += Number(this.#idle === true);
      return;
    }
    const event = shortenConsole(limited);
    const target = markerTarget(event);
    if (target.time) {
      event.timestamp = target.time;
    } else if (!isMarker(event)) {
      this.#follow(event);
    }
    if (this.#idle === true && !isMarker(event)) {
      this.#missed += changesPage(event) ? 1 : 0;
      return;
    }
    if (isSnapshot) {
      this.#missed = 0;
    }
    this.#noteJsonLd(event, replaced);
    this.#encode({
      done: false,
      event,
      sessionId: target.sessionId ?? this.#sessionId,
      windowId: target.windowId ?? this.#windowId,
    });
  }
  #noteJsonLd(event: ReplayEvent, repeat: boolean) {
    if (!this.#jsonLdReady || repeat) {
      this.#jsonLdReady = true;
      this.#scanJsonLd(repeat);
    }
    if (event.type === EventType.Custom && event.data.tag === jsonLdTag) {
      Object.assign(event.data, { href: this.#clean(location.href) });
    }
  }
  #onSnapshot(time: number) {
    this.#scheduleSnapshots();
    this.#limit?.reset();
    if (this.#page.recordCrossOriginIframes) {
      requestSnapshots();
    }
    this.#engine.persistence.registerOnce({ [firstSnapshot]: time });
    if (this.#triggers?.pending) {
      // Earlier events would only make sense with a snapshot that is now replaced.
      this.#drain();
      this.#buffer = sinceLastPage(this.#buffer);
    }
  }

  /** Follow the session, and notice when the visitor leaves or returns. */
  #follow(event: ReplayEvent) {
    const { session } = this.#engine;
    if (!session) {
      return;
    }
    const active = isInteraction(event);
    const threshold = this.#page.session_idle_threshold_ms || snapshotInterval;
    if (
      !active &&
      this.#idle !== true &&
      event.timestamp - this.#lastActivity > threshold
    ) {
      this.#idle = true;
      clearInterval(this.#snapshotTimer);
      this.custom("sessionIdle", {
        bufferLength: this.#buffer.data.length,
        bufferSize: this.#buffer.size,
        eventTimestamp: event.timestamp,
        lastActivityTimestamp: this.#lastActivity,
        sessionId: this.#sessionId,
        threshold,
        windowId: this.#windowId,
      });
      this.flush();
    }
    const { sessionId, windowId } = session.check(!active, event.timestamp);
    const returned = active && this.#idle === true;
    if (active) {
      this.#lastActivity = event.timestamp;
      this.#idle = false;
      if (returned) {
        this.custom("sessionNoLongerIdle", {
          reason: "user activity",
          type: event.type,
        });
      }
    }
    if (sessionId !== this.#sessionId || windowId !== this.#windowId) {
      const unseen = sessionId !== this.#sessionId && this.#idle !== false;
      this.#sessionId = sessionId;
      this.#windowId = windowId;
      this.#rotate(unseen);
      return;
    }
    if (active) {
      this.#release();
    }
    if (returned) {
      if (this.#missed > 0 && this.status !== "disabled") {
        this.#snapshot();
      }
      this.#scanJsonLd();
      this.#scheduleSnapshots();
    }
  }
  #onSession(id: string, windowId: string, change?: SessionChange) {
    const same = id === this.#sessionId && windowId === this.#windowId;
    if (!change || same) {
      return;
    }
    const expired =
      !change.noSessionId &&
      (change.activityTimeout || change.sessionPastMaximumLength);
    const details = {
      changeReason: { ...change },
      lastActivityTimestamp: this.#lastActivity,
      nextSessionId: id,
      nextWindowId: windowId,
    };
    const { sessionId: previousId, windowId: previousWindow } = {
      sessionId: this.#sessionId,
      windowId: this.#windowId,
    };
    if (expired) {
      this.custom("$session_ending", {
        ...details,
        currentSessionId: previousId,
        currentWindowId: previousWindow,
        flushed_size: this.#flushed,
      });
    }
    this.#engine.persistence.unregister(firstSnapshot);
    this.custom("$session_id_change", {
      changeReason: { ...change },
      sessionId: id,
      windowId,
    });
    this.#triggers?.forget();
    if (this.#idle !== false || !this.started) {
      const unseen = id !== this.#sessionId;
      this.#idle = "unknown";
      this.#rotate(unseen);
    }
    if (expired) {
      this.custom("$session_starting", {
        ...details,
        previousSessionId: previousId,
        previousWindowId: previousWindow,
      });
    }
    this.#triggers?.decide(id);
  }
  /** Restart, so that a new session begins with its own full snapshot. */
  #rotate(unseen: boolean) {
    if (this.#rotating) {
      return;
    }
    this.#rotating = true;
    try {
      this.#lastActivity = Date.now();
      this.stop();
      this.#kept = undefined;
      this.#limit = undefined;
      if (this.#allowed) {
        this.start("session_id_changed");
        this.#hold = unseen
          ? "no_interaction_since_session_rotated"
          : undefined;
        this.#sendsOnLeave = false;
      }
    } finally {
      this.#rotating = false;
    }
  }

  #encode(waiting: Waiting) {
    const compress = this.#page.compress_events !== false;
    const immediate =
      this.#waiting.length === 0 &&
      (!compress || !needsCompression(waiting.event));
    if (immediate) {
      this.#store(waiting, encodeNow(waiting.event, compress));
      return;
    }
    this.#waiting.push(waiting);
    if (!this.#delivered) {
      void this.#work();
    }
  }
  /** Compress one event after another, because their order matters. */
  async #work() {
    this.#delivered = true;
    try {
      for (let next = this.#waiting.at(0); next; next = this.#waiting.at(0)) {
        const compress = this.#page.compress_events !== false;
        // oxlint-disable-next-line no-await-in-loop -- Later events depend on earlier ones.
        const encoded = await encodeEvent(next.event, compress);
        if (!next.done) {
          this.#waiting.shift();
          this.#store(next, encoded);
        }
      }
    } finally {
      this.#delivered = false;
    }
  }
  /** Finish compression now. */
  #drain() {
    const compress = this.#page.compress_events !== false;
    for (const waiting of this.#waiting.splice(0)) {
      this.#store(waiting, encodeNow(waiting.event, compress));
    }
  }
  #store(waiting: Waiting, encoded: EncodedEvent) {
    waiting.done = true;
    const { event, sessionId, windowId } = waiting;
    if (this.status === "disabled") {
      this.#empty();
      return;
    }
    this.#checkSnapshot(event, sessionId);
    const moved = this.#buffer.sessionId !== sessionId;
    if (
      moved ||
      (this.#idle !== true &&
        !this.#hold &&
        wouldOverflow(this.#buffer, encoded))
    ) {
      this.flush();
      if (moved) {
        this.#buffer = emptyBuffer(sessionId, windowId);
      }
    }
    if (
      this.#hold &&
      (this.#overflowed || wouldOverflow(this.#buffer, encoded))
    ) {
      this.#overflowed = true;
      return;
    }
    addTo(this.#buffer, encoded);
    if (this.#idle !== true && !this.#hold) {
      this.#scheduleFlush();
    }
  }
  /** Changes without a full snapshot in the same session cannot be played. */
  #checkSnapshot(event: ReplayEvent, sessionId: string) {
    if (event.type === EventType.FullSnapshot) {
      this.#hasSnapshot = sessionId;
    } else if (
      event.type === EventType.IncrementalSnapshot &&
      this.#hasSnapshot !== undefined &&
      this.#hasSnapshot !== sessionId &&
      this.#requested !== sessionId
    ) {
      this.#requested = sessionId;
      this.#snapshot();
    }
  }

  #scheduleFlush() {
    this.#flushTimer ??= setTimeout(() => this.flush(), flushDelay);
  }
  get #isShort() {
    const minimum = this.#triggers?.minimumDuration;
    if (minimum === undefined) {
      return false;
    }
    const { first, last } = bufferTimes(this.#buffer);
    if (!this.#page.strictMinimumDuration) {
      const length = last === undefined ? -1 : last - this.#sessionStart;
      return length >= 0 && length < minimum;
    }
    const { persistence } = this.#engine;
    if (persistence.get(minimumReached) === this.#sessionId) {
      return false;
    }
    if (first === undefined || last === undefined || last - first < minimum) {
      return true;
    }
    persistence.register({ [minimumReached]: this.#sessionId });
    return false;
  }
  #noteWaiting(status: ReplayStatus) {
    const waiting =
      status === "buffering" ? (this.#triggers?.waiting ?? []) : [];
    const known = this.#engine.sessionStore.get(pendingConditions);
    if (waiting.length > 0 || listOf(known).length > 0) {
      this.#engine.registerForSession({ [pendingConditions]: waiting });
    }
  }
  /** Send the buffer, unless the settings or the visitor still hold it back. */
  flush(leaving = false) {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    if (this.#hold || this.#engine.consent.optedOut) {
      return;
    }
    const { status } = this;
    this.#noteWaiting(status);
    const { config } = this.#engine;
    const save = () => {
      if (leaving && this.#mayStore) {
        storeBuffer(config.persistence_name, config.token, this.#buffer);
      }
    };
    if (!["active", "sampled", "rrweb_error"].includes(status)) {
      this.#scheduleFlush();
      return;
    }
    if (this.#isShort) {
      save();
      this.#scheduleFlush();
      return;
    }
    const onlyNotes =
      this.#hasSnapshot !== this.#buffer.sessionId &&
      this.#buffer.data.every(({ type }) => type === EventType.Custom);
    if (onlyNotes && this.#buffer.data.length > 0) {
      if (this.#buffer.size > bufferLimit) {
        this.#empty();
      } else {
        save();
      }
      return;
    }
    const buffer = this.#buffer;
    this.#empty();
    if (buffer.data.length > 0) {
      for (const chunk of splitBuffer(buffer)) {
        this.#send(chunk);
      }
    }
  }
  #send({ data, sessionId, size, windowId }: ReplayBuffer) {
    this.#engine.persistence.register({
      [flushedSize]: { sessionId, size: this.#flushed + size },
    });
    const properties: Properties = {
      $lib: "web",
      $lib_version: libraryVersion,
      $session_id: sessionId,
      $snapshot_bytes: size,
      $snapshot_data: data,
      $snapshot_host: parseUrl(this.#clean(location.href) ?? "")?.hostname,
      $window_id: windowId,
    };
    const { dropped, oversized, oversizedBytes } = this.#limit ?? {};
    if (dropped) {
      properties.$sdk_debug_replay_throttled_mutations_dropped = dropped;
    }
    if (oversized) {
      properties.$sdk_debug_replay_oversized_mutations_dropped = oversized;
      properties.$sdk_debug_replay_oversized_mutation_bytes_dropped =
        oversizedBytes;
    }
    this.#engine.capture("$snapshot", properties, {
      _batchKey: "recordings",
      _noTruncate: true,
      _url: this.#engine.router.url("api", this.#settings?.endpoint ?? "/s/"),
      skip_client_rate_limiting: true,
    });
  }
  #empty() {
    this.#buffer = emptyBuffer(this.#sessionId, this.#windowId);
  }
  #restoreBuffer() {
    const { config, distinctId } = this.#engine;
    const kept = this.#kept;
    this.#kept = undefined;
    const ids = { sessionId: this.#sessionId, windowId: this.#windowId };
    const left = takeBuffer(config.persistence_name, config.token, ids);
    const saved = this.#page.selectMaskingFn ? undefined : left;
    const isSame =
      kept?.buffer.sessionId === this.#sessionId &&
      kept.buffer.windowId === this.#windowId &&
      kept.person === distinctId;
    this.#buffer =
      (isSame ? kept.buffer : saved) ??
      emptyBuffer(this.#sessionId, this.#windowId);
    if (this.#buffer.data.some(({ type }) => type === EventType.FullSnapshot)) {
      this.#hasSnapshot = this.#sessionId;
    }
  }
  #onLeave() {
    if (this.status === "buffering") {
      this.#waiting = [];
      this.#empty();
      return;
    }
    if (this.#hold && this.#sendsOnLeave && this.#wasVisible) {
      this.#hold = undefined;
    }
    this.#recording?.flush();
    this.#drain();
    this.flush(true);
  }

  #snapshot() {
    if (this.#early) {
      this.#early.push(() => this.#snapshot());
      return;
    }
    this.#recording?.snapshot();
  }
  /** The time between two full snapshots, or zero for none. */
  get #interval() {
    const {
      full_snapshot_interval_millis: chosen = snapshotInterval,
      trigger_pending_buffer_interval_millis: pending = 0,
    } = this.#page;
    if (
      !this.#triggers?.pending ||
      ["active", "sampled"].includes(this.status)
    ) {
      return chosen;
    }
    const isUsable = pending >= 1000 && pending <= 3_600_000;
    return isUsable ? pending : pendingInterval;
  }
  #scheduleSnapshots() {
    clearInterval(this.#snapshotTimer);
    if (this.#idle === true || !this.started) {
      return;
    }
    if (this.#interval) {
      this.#snapshotTimer = setInterval(() => this.#snapshot(), this.#interval);
    }
  }

  custom(tag: string, payload: Properties): boolean {
    if (this.#early) {
      this.#early.push(() => this.custom(tag, payload));
      return true;
    }
    if (!this.#recording || this.#engine.consent.optedOut) {
      return false;
    }
    // SAFETY: A JSON copy holds only JSON values.
    this.#recording.custom(tag, parseJson(stringify(payload)) as Json);
    return true;
  }
  log(message: string, level = "log") {
    this.#recording?.plugin("rrweb/console@1", {
      level,
      payload: [JSON.stringify(message)],
      trace: [],
    });
  }
  /** Send what was recorded so far, because the visitor is about to change. */
  finish() {
    this.#recording?.flush();
    this.#drain();
    this.flush();
  }
  stop() {
    this.#recording?.flush();
    this.#drain();
    this.flush();
    if (this.#hold && this.#buffer.data.length > 0) {
      this.#kept = {
        buffer: this.#buffer,
        person: this.#engine.distinctId,
      };
    }
    this.#remove();
  }
  /** Stop and forget everything that was not sent. */
  discard() {
    this.#waiting = [];
    this.#kept = undefined;
    const { config } = this.#engine;
    storeBuffer(config.persistence_name, config.token);
    this.#remove();
  }
  #remove() {
    const recording = this.#recording;
    this.#recording = undefined;
    this.#early = undefined;
    this.#lifetime.abort();
    for (const stop of this.#stops.splice(0)) {
      stop();
    }
    this.#triggers?.stop();
    this.#limit?.stop();
    recording?.stop();
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    clearInterval(this.#snapshotTimer);
    this.#waiting = [];
    this.#blocked = false;
    this.#lastUrl = "";
    this.#empty();
  }
}
