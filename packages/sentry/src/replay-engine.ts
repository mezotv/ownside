import { receiveFrames, sendToParent } from "@ownside/replay/frames";
import { EventType } from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";
import { record } from "@ownside/replay/record";
import type { Recording } from "@ownside/replay/record";

import { cleanRecorded } from "./addresses.js";
import type { Client } from "./client.js";
import { inspect } from "./detail.js";
import { normalize } from "./normalize.js";
import { warn } from "./patch.js";
import { ReplayBuffer } from "./replay-buffer.js";
import type { ReplayCanvas } from "./replay-canvas.js";
import { ClickWatch } from "./replay-clicks.js";
import {
  createBreadcrumb,
  customEvent,
  toMilliseconds,
} from "./replay-events.js";
import type {
  CustomReplayEvent,
  RecordedEvent,
  ReplayBreadcrumb,
} from "./replay-events.js";
import { withoutMedia } from "./replay-media.js";
import { createDescriber } from "./replay-nodes.js";
import type { Describer } from "./replay-nodes.js";
import { privacyRules, recorderOptions } from "./replay-options.js";
import type { ReplaySettings } from "./replay-options.js";
import { ReplayRefusedError, sendSegment } from "./replay-send.js";
import {
  deleteSession,
  isOver,
  isPast,
  openSession,
  saveSession,
} from "./replay-session.js";
import type { ReplaySession } from "./replay-session.js";
import { createThrottle, Debounce } from "./replay-timing.js";
import { memorySpan, ReplayTimeline } from "./replay-vitals.js";
import type { ReplaySpan } from "./replay-vitals.js";

export type RecordingMode = "session" | "buffer";
export type StopReason =
  | "eventBufferError"
  | "eventBufferOverflow"
  | "manual"
  | "mutationLimit"
  | "sendError"
  | "sessionExpired";

const idlePause = 300_000;
const idleExpire = 900_000;
const bufferLength = 60_000;
const shortestCheckout = 360_000;
const mostValues = 100;
const defaultClickThreshold = 7000;

const isInForeignPage = () => {
  if (window.parent === window) {
    return false;
  }
  try {
    return !window.parent.document;
  } catch {
    // The browser hides the document of another origin.
    return true;
  }
};
/** Exact origins only. A wildcard or a path would reach pages the site did not name. */
const readOrigins = (listed: string[]) =>
  listed.flatMap((entry) => {
    const origin = URL.parse(entry)?.origin;
    return origin && origin !== "null" ? [origin] : [];
  });
const missing = (option: string) =>
  warn(
    `[Sentry] \`recordCrossOriginIframes\` needs \`${option}\` in the replay options. No recording passes between the pages without it.`
  );

/** Wait for callbacks that need no timer, which also run while a page unloads. */
const settleTasks = async () => {
  for (let turn = 0; turn < 8; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn runs one level of callbacks
    await Promise.resolve();
  }
};

/** Record the page, keep the events and decide when to send them. */
export class ReplayEngine {
  readonly settings: ReplaySettings;
  readonly describer: Describer;
  readonly clicks: ClickWatch | undefined;
  readonly #client: Client;
  readonly #canvas: ReplayCanvas | undefined;
  readonly #timeline: ReplayTimeline;
  readonly #debounce: Debounce;
  readonly #accept = createThrottle();
  #session: ReplaySession | undefined;
  #buffer: ReplayBuffer | undefined;
  #recording: Recording | undefined;
  #stopFrames: (() => void) | undefined;
  #mode: RecordingMode = "session";
  #enabled = false;
  #paused = false;
  #closed = false;
  #manual = false;
  #activity = Date.now();
  #startedAt = Date.now();
  #flushing: Promise<void> | undefined;
  readonly #errorIds = new Set<string>();
  readonly #traceIds = new Set<string>();
  readonly #segmentNames = new Set<string>();
  #urls: string[] = [];
  /** Set by the listeners. Called when a recording starts and when it ends. */
  listen: (() => () => void) | undefined;
  #unlisten: (() => void) | undefined;

  constructor(
    client: Client,
    settings: ReplaySettings,
    canvas: ReplayCanvas | undefined,
    route: () => string | undefined
  ) {
    this.#client = client;
    this.settings = settings;
    this.#canvas = canvas;
    canvas?.connect((element) => this.#recording?.captureCanvas(element));
    const mirror = () => this.#recording?.mirror;
    this.describer = createDescriber(privacyRules(settings), mirror);
    this.#timeline = new ReplayTimeline(client.hub, mirror);
    this.#debounce = new Debounce(
      () => this.#flush(),
      settings.flushMinDelay,
      settings.flushMaxDelay
    );
    if (settings.slowClickTimeout) {
      this.clicks = new ClickWatch(client.hub, {
        ignoreSelector: settings.slowClickIgnoreSelectors.join(","),
        report: (breadcrumb) => this.addBreadcrumb(breadcrumb),
        route,
        timeout: (settings.slowClickTimeout || defaultClickThreshold) / 1000,
      });
    }
    // Disposal closes the client too. Neither sends what is still buffered.
    client.on("close", () => this.close());
  }

  get enabled() {
    return this.#enabled;
  }
  /** True once the client ended, after which nothing can start this again. */
  get closed() {
    return this.#closed;
  }
  get paused() {
    return this.#paused;
  }
  get mode() {
    return this.#mode;
  }
  get id() {
    return this.#session?.id;
  }
  /** The replay, unless the visitor was not sampled. */
  get sampledId() {
    return this.#session?.sampled === false ? undefined : this.#session?.id;
  }
  get expired() {
    return this.#session !== undefined && isOver(this.#session, this.#limits);
  }
  get #limits() {
    return {
      maxReplayDuration: this.settings.maxReplayDuration,
      sessionIdleExpire: idleExpire,
    };
  }
  fail(error: Error) {
    if (this.settings._experiments.captureExceptions) {
      this.#client.captureException(error, {
        mechanism: { handled: true, type: "auto.function.replay.debug" },
      });
    }
    this.settings.onError?.(error);
  }
  #failWith(error: Error | string) {
    this.fail(error instanceof Error ? error : new Error(error));
  }

  /** Start as the sample rates decide. Without rates the page starts it. */
  sample(previousSessionId?: string) {
    const { errorSampleRate, sessionSampleRate } = this.settings;
    this.#manual = errorSampleRate <= 0 && sessionSampleRate <= 0;
    if (this.#manual || this.#closed || !this.#client.enabled) {
      return;
    }
    const session = this.#open(
      sessionSampleRate,
      errorSampleRate > 0,
      previousSessionId
    );
    if (session.sampled !== false) {
      this.#begin(
        session.sampled === "buffer" && session.segmentId === 0
          ? "buffer"
          : "session"
      );
    }
  }
  start() {
    if (!this.#enabled && !this.#closed && this.#client.enabled) {
      this.#activity = Date.now();
      this.#open(1, false);
      this.#begin("session");
    }
  }
  startBuffering() {
    if (!this.#enabled && !this.#closed && this.#client.enabled) {
      this.#open(0, true);
      this.#begin("buffer");
    }
  }
  #open(
    sampleRate: number,
    allowBuffering: boolean,
    previousSessionId?: string
  ) {
    const session = openSession(this.#limits, {
      allowBuffering,
      previousSessionId,
      sampleRate,
      sticky: this.settings.stickySession,
    });
    this.#session = session;
    return session;
  }
  #begin(mode: RecordingMode) {
    this.#mode = mode;
    this.#reset();
    this.#touchSession();
    this.#buffer = new ReplayBuffer(this.settings.useCompression);
    this.#unlisten?.();
    this.#unlisten = this.listen?.();
    this.#timeline.start();
    this.#enabled = true;
    this.#paused = false;
    if (this.#session) {
      this.#client.emit("replayStart", {
        recordingMode: mode,
        sessionId: this.#session.id,
      });
    }
    this.#record();
    if (this.#mode === "session") {
      this.linkTrace(this.id);
    }
  }
  #reset() {
    const { hash, origin, pathname, search } = location;
    this.#timeline.clear();
    this.#clearContext();
    this.#startedAt = Date.now();
    this.#urls.push(`${origin}${pathname}${search}${hash}`);
  }
  #clearContext() {
    this.#errorIds.clear();
    this.#traceIds.clear();
    this.#segmentNames.clear();
    this.#urls = [];
  }
  /** Tell services that later requests belong to this replay, or stop doing so. */
  linkTrace(id?: string) {
    const { scope, tracer } = this.#client.hub;
    const contexts = [scope.getPropagationContext().dsc];
    if (scope.span) {
      contexts.push(tracer.contextOf(scope.span));
    }
    for (const context of contexts) {
      if (context && id) {
        context.replay_id = id;
      } else if (context) {
        Reflect.deleteProperty(context, "replay_id");
      }
    }
  }

  #record() {
    let first = true;
    const handle = (event: ReplayEvent, isCheckout: boolean) => {
      const checkout = isCheckout || first;
      try {
        if (!this.check()) {
          return;
        }
        first = false;
        this.#receive(event, checkout);
      } catch (error) {
        this.#failWith(error instanceof Error ? error : String(error));
      }
    };
    const { _experiments: experiments, blockAllMedia } = this.settings;
    const crossOrigin = experiments.recordCrossOriginIframes === true;
    const inner = crossOrigin && isInForeignPage();
    const forward = inner ? this.#forwarder() : undefined;
    const options = {
      ...recorderOptions(this.settings, this.#canvas?.getOptions()),
      emit: (event: ReplayEvent, isCheckout: boolean) => {
        const kept = blockAllMedia ? withoutMedia(event) : event;
        if (kept) {
          (forward ?? handle)(kept, isCheckout);
        }
      },
      onError: (error: Error) => {
        if (experiments.captureExceptions) {
          this.#client.captureException(error);
        }
      },
      onMutation: (records: MutationRecord[]) => this.#mutated(records),
    };
    const { continuousCheckout } = experiments;
    let interval: number | undefined;
    if (this.#mode === "buffer") {
      interval = bufferLength;
    } else if (continuousCheckout) {
      interval = Math.max(shortestCheckout, continuousCheckout);
    }
    this.#recording = record(
      interval ? { ...options, checkoutEveryNms: interval } : options
    );
    if (crossOrigin && !inner) {
      const origins = readOrigins(this.settings.allowedFrameOrigins);
      if (origins.length === 0) {
        missing("allowedFrameOrigins");
        return;
      }
      this.#stopFrames = receiveFrames({
        emit: (event) => handle(event, false),
        isBlocked: this.#recording.isBlocked,
        mirror: this.#recording.mirror,
        origins,
      });
    }
  }
  /** Pass the recording to the page around this one, if the site trusts it. */
  #forwarder() {
    const origins = readOrigins(this.settings.allowedParentOrigins);
    if (origins.length === 0) {
      missing("allowedParentOrigins");
    }
    const send = sendToParent(origins);
    return (event: ReplayEvent, isCheckout: boolean) =>
      send(cleanRecorded(event, this.#client), isCheckout);
  }
  #stopRecording() {
    const recording = this.#recording;
    this.#recording = undefined;
    this.#stopFrames?.();
    this.#stopFrames = undefined;
    recording?.stop();
  }
  #receive(event: ReplayEvent, isCheckout: boolean) {
    this.clicks?.observe(event, this.#recording?.mirror);
    const buffering = this.#mode === "buffer";
    if (buffering && isCheckout) {
      this.#reset();
    }
    if (!this.#add(event, isCheckout)) {
      return;
    }
    if (!isCheckout) {
      this.#schedule();
      return;
    }
    const session = this.#session;
    if (session?.segmentId === 0) {
      this.#add(this.#optionsEvent(), false);
    }
    const earliest = this.#buffer?.earliest;
    if (buffering && session && !session.dirty && earliest) {
      session.started = earliest;
      this.#save();
    }
    if (!session?.previousSessionId) {
      this.#schedule();
    }
  }
  #optionsEvent() {
    const { settings } = this;
    return customEvent(
      "options",
      {
        blockAllMedia: settings.blockAllMedia,
        errorSampleRate: settings.errorSampleRate,
        maskAllInputs: settings.maskAllInputs,
        maskAllText: settings.maskAllText,
        networkCaptureBodies: settings.networkCaptureBodies,
        networkDetailHasUrls: settings.networkDetailAllowUrls.length > 0,
        networkRequestHasHeaders: settings.networkRequestHeaders.length > 0,
        networkResponseHasHeaders: settings.networkResponseHeaders.length > 0,
        sessionSampleRate: settings.sessionSampleRate,
        shouldRecordCanvas: this.#canvas !== undefined,
        useCompression: this.#buffer?.compressing ?? false,
        useCompressionOption: settings.useCompression,
      },
      Date.now()
    );
  }
  #mutated(records: MutationRecord[]) {
    const { _experiments, mutationBreadcrumbLimit, mutationLimit } =
      this.settings;
    const ignored = (_experiments.ignoreMutations ?? []).join(",");
    if (
      ignored &&
      records.some(({ target }) =>
        (target instanceof Element ? target : target.parentElement)?.matches(
          ignored
        )
      )
    ) {
      return false;
    }
    const count = records.length;
    const limit = mutationLimit > 0 && count > mutationLimit;
    if (limit || count > mutationBreadcrumbLimit) {
      this.#note(
        createBreadcrumb({
          category: "replay.mutations",
          data: { count, limit },
        })
      );
    }
    if (limit) {
      void this.stop("mutationLimit", this.#mode === "session");
      return false;
    }
    return true;
  }

  /** Add an event unless the replay is paused, too old or full. */
  #add(event: RecordedEvent, isCheckout: boolean) {
    const time = toMilliseconds(event.timestamp);
    if (
      !this.#buffer ||
      this.#paused ||
      !this.#enabled ||
      time + idlePause < Date.now() ||
      time > this.#startedAt + this.settings.maxReplayDuration
    ) {
      return false;
    }
    this.#store(this.#buffer, event, isCheckout);
    return true;
  }
  #store(buffer: ReplayBuffer, event: RecordedEvent, isCheckout: boolean) {
    if (buffer.waitForCheckout && !isCheckout) {
      return;
    }
    const buffering = this.#mode === "buffer";
    if (isCheckout) {
      if (buffering) {
        buffer.clear();
      }
      buffer.hasCheckout = true;
      buffer.waitForCheckout = false;
    }
    const kept = this.#filter(event);
    let reason: StopReason = "eventBufferOverflow";
    try {
      if (!kept || buffer.add(cleanRecorded(kept, this.#client))) {
        return;
      }
    } catch (error) {
      reason = "eventBufferError";
      this.#failWith(error instanceof Error ? error : String(error));
    }
    const full = reason === "eventBufferOverflow";
    this.#client.recordDroppedEvent(
      full ? "buffer_overflow" : "internal_sdk_error",
      "replay"
    );
    if (full && buffering) {
      buffer.clear();
      buffer.waitForCheckout = true;
      return;
    }
    if (full) {
      this.#failWith("Event buffer exceeded maximum size of 20000000.");
    }
    void this.stop(reason);
  }
  #filter(event: RecordedEvent): RecordedEvent | null | undefined {
    const { beforeAddRecordingEvent: change } = this.settings;
    if (!change || event.type !== EventType.Custom) {
      return event;
    }
    try {
      // SAFETY: Custom events of the recorder have the same members.
      return change(event as CustomReplayEvent);
    } catch {
      return null;
    }
  }
  #addThrottled(event: RecordedEvent) {
    const result = this.#accept();
    if (result === "accepted") {
      this.#add(event, false);
    } else if (result === "throttled") {
      const breadcrumb = createBreadcrumb({ category: "replay.throttled" });
      const notice = customEvent(
        "breadcrumb",
        breadcrumb,
        breadcrumb.timestamp
      );
      notice.data.metric = true;
      if (this.#add(notice, false)) {
        this.#schedule();
      }
    }
  }
  /** Send soon. A replay in buffer mode waits for an error instead. */
  #schedule() {
    if (this.#mode === "session" && this.#enabled) {
      void this.#debounce.call();
    }
  }
  /** Add a breadcrumb as it is, with its time in seconds. */
  #note(breadcrumb: ReplayBreadcrumb) {
    this.#addThrottled(
      customEvent("breadcrumb", breadcrumb, breadcrumb.timestamp)
    );
    this.#schedule();
  }
  addBreadcrumb(breadcrumb: ReplayBreadcrumb) {
    const { category = "", timestamp } = breadcrumb;
    if (category === "ui.click" || category === "ui.input") {
      this.trackActivity();
    } else {
      this.check();
    }
    const payload = normalize(inspect(breadcrumb), 10, 1000);
    this.#addThrottled(customEvent("breadcrumb", payload, timestamp * 1000));
    if (category !== "console") {
      this.#schedule();
    }
  }
  /** Mark the feedback on the timeline, which also counts as activity. */
  addFeedback(id: string | undefined, timestamp: number | undefined) {
    this.trackActivity();
    if (timestamp) {
      this.#addThrottled(
        customEvent(
          "breadcrumb",
          {
            category: "sentry.feedback",
            data: { feedbackId: id },
            timestamp,
            type: "default",
          },
          timestamp * 1000
        )
      );
      this.#schedule();
    }
  }
  addSpan({ data, end, name, start, type }: ReplaySpan) {
    this.#addThrottled(
      customEvent(
        "performanceSpan",
        {
          data,
          description: name,
          endTimestamp: end,
          op: type,
          startTimestamp: start,
        },
        start
      )
    );
  }
  navigated(from: string | undefined, to: string) {
    const now = Date.now() / 1000;
    this.#urls.push(to);
    this.trackActivity();
    this.addSpan({
      data: { previous: from },
      end: now,
      name: to,
      start: now,
      type: "navigation.push",
    });
    this.#schedule();
  }
  addErrorId(id: string | undefined) {
    if (id && this.#errorIds.size < mostValues) {
      this.#errorIds.add(id);
    }
  }
  addSegment(traceId: string | undefined, name: string | undefined) {
    if (traceId && this.#traceIds.size < mostValues) {
      this.#traceIds.add(traceId);
    }
    if (name && this.#segmentNames.size < mostValues) {
      this.#segmentNames.add(name);
    }
  }
  /** An error in buffer mode was chosen, so its replay will be sent. */
  markDirty() {
    if (this.#session?.sampled === "buffer") {
      this.#session.dirty = true;
      this.#save();
    }
  }

  /** The visitor did something. This also ends a pause. */
  trackActivity() {
    this.#activity = Date.now();
    if (!this.#recording) {
      this.#resume();
      return;
    }
    this.check();
    this.#touchSession();
  }
  keyPressed() {
    this.#activity = Date.now();
    this.#touchSession();
  }
  #touchSession(time = Date.now()) {
    if (this.#session) {
      this.#session.lastActivity = time;
      this.#save();
    }
  }
  #save() {
    if (this.#session && this.settings.stickySession) {
      saveSession(this.#session);
    }
  }
  /** Pause an idle replay and replace an expired one. True when it can continue. */
  check() {
    if (
      isPast(this.#activity, idlePause) &&
      this.#session?.sampled === "session"
    ) {
      this.#pause();
      return false;
    }
    return this.#renew();
  }
  #renew() {
    if (!this.#session) {
      return false;
    }
    if (!this.expired) {
      return true;
    }
    if (this.#enabled) {
      const { id } = this.#session;
      void this.#restart(id);
    }
    return false;
  }
  async #restart(previousSessionId: string) {
    await this.stop("sessionExpired");
    this.sample(previousSessionId);
  }
  #pause() {
    if (!this.#paused) {
      this.#paused = true;
      this.#stopRecording();
    }
  }
  #resume() {
    if (this.#renew() && this.#paused) {
      this.#paused = false;
      this.#record();
    }
  }
  /** The page lost focus or is hidden, so it may not come back. */
  leave(breadcrumb?: ReplayBreadcrumb) {
    if (!this.#session) {
      return;
    }
    if (this.expired) {
      this.linkTrace();
      return;
    }
    if (breadcrumb) {
      this.#note(breadcrumb);
    }
    if (this.#mode !== "buffer") {
      void this.#flushNow();
    }
  }
  returned(breadcrumb?: ReplayBreadcrumb) {
    if (this.#session && this.check() && breadcrumb) {
      this.#note(breadcrumb);
    }
  }

  async stop(reason: StopReason = "manual", flush = false) {
    if (!this.#enabled) {
      return;
    }
    this.#enabled = false;
    this.#mode = "buffer";
    this.#client.emit("replayEnd", { reason, sessionId: this.id });
    this.linkTrace();
    this.#unlisten?.();
    this.#unlisten = undefined;
    this.#timeline.stop();
    this.#stopRecording();
    this.#debounce.cancel();
    if (flush) {
      await this.#flush(true);
    }
    this.#buffer = undefined;
    this.#session = undefined;
    deleteSession();
  }
  close() {
    this.#closed = true;
    this.#enabled = false;
    this.linkTrace();
    this.#timeline.stop();
    this.#debounce.cancel();
    this.#unlisten?.();
    this.#unlisten = undefined;
    this.clicks?.stop();
    this.#session = undefined;
    this.#buffer = undefined;
    this.#stopRecording();
  }

  flushSoon() {
    return this.#debounce.call();
  }
  #flushNow() {
    void this.#debounce.call();
    return this.#debounce.flush();
  }
  /** Send what is buffered and, unless told otherwise, record everything from now on. */
  async send(continueRecording = true) {
    if (this.#mode === "session") {
      await this.#flushNow();
      return;
    }
    const time = Date.now();
    await this.#flushNow();
    this.#stopRecording();
    if (!continueRecording || this.mode === "session" || !this.#enabled) {
      return;
    }
    this.#mode = "session";
    if (this.#session) {
      this.#session.dirty = false;
      this.#activity = time;
      this.#touchSession(time);
      this.linkTrace(this.#session.id);
    }
    this.#record();
  }
  async #flush(force = false) {
    if ((!this.#enabled && !force) || !this.check() || !this.#session) {
      return;
    }
    const age = Date.now() - this.#session.started;
    this.#debounce.cancel();
    if (age < this.settings.minReplayDuration) {
      void this.#debounce.call();
      return;
    }
    if (age > this.settings.maxReplayDuration + 5000) {
      return;
    }
    const waiting = this.#flushing !== undefined;
    this.#flushing ??= this.#sendSegment();
    await this.#flushing;
    this.#flushing = undefined;
    if (waiting) {
      void this.#debounce.call();
    }
  }
  #addTimings() {
    const from = this.#manual ? this.#startedAt / 1000 : 0;
    const spans = this.#timeline.take().filter(({ start }) => start >= from);
    for (const span of spans) {
      this.addSpan(span);
    }
  }
  async #sendSegment() {
    const buffer = this.#buffer;
    const session = this.#session;
    this.#addTimings();
    // An event that is still being prepared belongs to this segment.
    await settleTasks();
    if (!session || !buffer?.hasEvents || session !== this.#session) {
      return;
    }
    const memory = memorySpan();
    if (memory) {
      this.addSpan(memory);
    }
    try {
      const { earliest } = buffer;
      if (!this.#manual && session.segmentId === 0 && earliest) {
        this.#startedAt = Math.min(this.#startedAt, earliest);
      }
      const now = Date.now();
      const start = this.#startedAt;
      if (now - start > this.settings.maxReplayDuration + 30_000) {
        throw new ReplayRefusedError(
          "Session is too long, not sending replay",
          "invalid"
        );
      }
      const context = {
        errorIds: [...this.#errorIds],
        segmentNames: [...this.#segmentNames],
        traceIds: [...this.#traceIds],
        urls: this.#urls,
      };
      this.#clearContext();
      const { id, sampled, segmentId } = session;
      session.segmentId += 1;
      this.#save();
      const bytes = await buffer.finish();
      // As in the original, a later Sentry.init decides where the replay goes.
      await sendSegment(
        this.#client.hub.client ?? this.#client,
        { ...context, bytes, end: now, id, sampled, segmentId, start },
        (error) => this.fail(error)
      );
    } catch (error) {
      this.#failWith(error instanceof Error ? error : String(error));
      void this.stop("sendError");
      const reason =
        error instanceof ReplayRefusedError ? error.reason : "send_error";
      this.#client.recordDroppedEvent(reason, "replay");
    }
  }
}
