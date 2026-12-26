import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import type { Cookies } from "./cookies.js";
import type { Hub } from "./hub.js";
import { RecordingRules } from "./recording-rules.js";
import type { Run } from "./run.js";
import type { Settings } from "./settings.js";
import type { Transport } from "./transport.js";
import type { Visitor } from "./visitor.js";
import { recordingCookie } from "./visitor.js";

export interface RecordedEvent {
  timestamp: number;
  type: number;
}
export interface RecorderOptions {
  blockSelector?: string;
  changesFirst: boolean;
  checkoutEveryNms: number;
  checkoutEveryNth: number;
  emit: (event: RecordedEvent) => void;
  inlineStylesheet: boolean;
  layout: "rrweb-alpha";
  maskAllInputs: boolean;
  sampling: { media: number; mousemove: number; scroll: number };
  slimDOM: boolean;
}
/** Starts a recording of the page, such as `record` of `@ownside/replay/record`. */
export type SessionRecorder = (options: RecorderOptions) => {
  snapshot: (isCheckout?: boolean) => void;
  stop: () => void;
};
export interface RecordingParts {
  cookies: Cookies;
  hub: Hub;
  recorder: SessionRecorder | undefined;
  run: Run;
  settings: Settings;
  signal: AbortSignal;
  transport: Transport;
  visitor: Visitor;
}

const longest = 1_800_000;
const largestUpload = 5_242_880;
const fullBatch = 20;
const compressed = async (events: RecordedEvent[]) => {
  const stream = new Blob([JSON.stringify(events)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return [...new Uint8Array(await new Response(stream).arrayBuffer())];
};
type Phase = "START" | "DELTA" | "END";

/** Records the visits of known users when the account and the page allow it. */
export class SessionRecording {
  readonly #parts: RecordingParts;
  readonly #rules: RecordingRules;
  #events: RecordedEvent[] = [];
  #urls = new Set<string>();
  #session = "";
  #recording: ReturnType<SessionRecorder> | undefined;
  #stopUploads: (() => void) | undefined;
  #stopLimit: (() => void) | undefined;
  #stopWatching: (() => void) | undefined;
  #isFirstUpload = true;
  #isFirstEvent = true;
  #isDeferred = false;
  #isScheduled = false;
  #hasStarted = false;
  #hasLeftStart = false;
  #isUploading = false;
  #isEnding = false;
  constructor(parts: RecordingParts) {
    this.#parts = parts;
    this.#rules = new RecordingRules(parts.settings);
    const { hub, recorder, signal } = parts;
    if (!recorder) {
      return;
    }
    hub.on("configured", (answer) =>
      this.#rules.load(fieldsOf(fieldsOf(answer).sessionRecordingConfiguration))
    );
    hub.on("identifyConfigRefetched", () => this.#identified(recorder));
    signal.addEventListener("abort", () => this.#halt(), { once: true });
  }
  get #isUnwanted() {
    const { settings, visitor } = this.#parts;
    return !(
      settings.is("enableSessionRecording") &&
      settings.is("enableTag") &&
      visitor.facts.vt !== "0" &&
      this.#rules.isEligible
    );
  }
  /** Whether an earlier page of this session has started the recording. */
  get #isContinued() {
    const { cookies, visitor } = this.#parts;
    const session = visitor.facts.s;
    return session !== undefined && cookies.get(recordingCookie) === session;
  }
  #identified(recorder: SessionRecorder) {
    if (this.#isUnwanted) {
      if (this.#recording) {
        this.stop();
      }
      return;
    }
    const rules = this.#rules;
    const isContinued = this.#isContinued;
    const isReady = rules.hasStart
      ? !rules.isBlocked() &&
        (isContinued ? rules.isAllowed() : rules.isStart())
      : rules.isAllowed();
    if (!isReady) {
      this.#isDeferred = true;
      this.#watch(recorder);
      return;
    }
    this.#hasStarted = true;
    this.#start(recorder);
  }
  #start(recorder: SessionRecorder) {
    if (this.#recording) {
      return;
    }
    this.#session = String(this.#parts.visitor.facts.s ?? "");
    this.#events = [];
    this.#urls.clear();
    this.#isFirstEvent = true;
    this.#isFirstUpload = !this.#isContinued;
    this.#record(recorder);
    this.#stopLimit = later(this.#parts.signal, longest, () => this.stop());
    this.#watch(recorder);
  }
  #record(recorder: SessionRecorder) {
    const { settings, signal } = this.#parts;
    this.#recording = recorder({
      changesFirst: false,
      checkoutEveryNms: 30_000,
      checkoutEveryNth: 200,
      emit: (event) => this.#keep(event),
      inlineStylesheet: true,
      layout: "rrweb-alpha",
      sampling: { media: 800, mousemove: 5, scroll: 150 },
      slimDOM: true,
      ...this.#rules.privacy(),
    });
    this.#stopUploads = every(
      signal,
      settings.number("sessionRecordingUploadInterval"),
      () => {
        if (this.#events.length > 0) {
          this.#upload();
        }
      }
    );
  }
  #watch(recorder: SessionRecorder) {
    this.#stopWatching ??= this.#parts.hub.on("pageview", () =>
      this.#moved(recorder)
    );
  }
  get #canStart() {
    const rules = this.#rules;
    return (
      rules.hasStart &&
      !this.#hasStarted &&
      rules.isStart() &&
      !rules.isBlocked()
    );
  }
  #moved(recorder: SessionRecorder) {
    const rules = this.#rules;
    if (rules.hasStart && this.#hasStarted && !rules.isStart()) {
      this.#hasLeftStart = true;
    }
    if (!(this.#canStart || rules.isAllowed())) {
      this.#pause();
      return;
    }
    if (this.#isScheduled) {
      return;
    }
    this.#isScheduled = true;
    const { signal: run } = this.#parts.run;
    // Two frames let the page draw its new view first.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!run.aborted) {
          this.#isScheduled = false;
          this.#continue(recorder);
        }
      });
    });
  }
  #continue(recorder: SessionRecorder) {
    const rules = this.#rules;
    const isKnown = this.#hasStarted || !rules.hasStart;
    if (!(this.#canStart || (isKnown && rules.isAllowed()))) {
      return;
    }
    this.#hasStarted = true;
    if (this.#recording) {
      this.#recording.snapshot(true);
    } else if (this.#isDeferred) {
      this.#isDeferred = false;
      this.#start(recorder);
    } else {
      this.#record(recorder);
    }
  }
  #pause() {
    if (!this.#recording) {
      return;
    }
    this.#endRecorder();
    if (this.#events.length > 0) {
      this.#upload();
    }
  }
  #endRecorder() {
    const recording = this.#recording;
    this.#recording = undefined;
    recording?.stop();
    this.#stopUploads?.();
  }
  #halt() {
    this.#endRecorder();
    this.#stopLimit?.();
    this.#stopWatching?.();
    this.#stopWatching = undefined;
  }
  /** End the recording and tell PX that nothing follows. */
  stop() {
    if (!this.#recording) {
      if (!this.#parts.recorder || !this.#isContinued) {
        return;
      }
      this.#isFirstUpload = false;
    }
    this.#halt();
    this.#upload(true);
  }
  /** Stop without a last upload, as if nothing had been recorded. */
  discard() {
    this.#halt();
    this.#events = [];
    this.#urls.clear();
    this.#session = "";
    this.#isFirstUpload = true;
    this.#isDeferred = false;
    this.#isScheduled = false;
    this.#hasStarted = false;
    this.#hasLeftStart = false;
    this.#isUploading = false;
    this.#isEnding = false;
  }
  /** Send what waits for the next upload. */
  flush() {
    if (this.#recording && this.#events.length > 0) {
      this.#upload();
    }
  }
  #keep(event: RecordedEvent) {
    const rules = this.#rules;
    const isAtStart =
      rules.hasStart &&
      !this.#hasLeftStart &&
      rules.isStart() &&
      !rules.isBlocked();
    if (!(isAtStart || rules.isAllowed())) {
      return;
    }
    this.#events.push(event);
    this.#urls.add(rules.pageUrl());
    if (this.#isFirstEvent || this.#events.length >= fullBatch) {
      this.#isFirstEvent = false;
      this.#upload();
    }
  }
  #phase(isLast: boolean): Phase {
    if (this.#isFirstUpload) {
      this.#isFirstUpload = false;
      return "START";
    }
    return isLast ? "END" : "DELTA";
  }
  #upload(isLast = false) {
    const { signal: run } = this.#parts.run;
    if (run.aborted) {
      return;
    }
    if (this.#isUploading) {
      this.#isEnding ||= isLast;
      return;
    }
    this.#isEnding &&= !isLast;
    if (this.#events.length === 0 && !isLast) {
      return;
    }
    this.#isUploading = true;
    const events = this.#events.splice(0);
    const urls = [...this.#urls];
    this.#urls.clear();
    const phase = this.#phase(isLast);
    const work = async () => {
      const isSent = isLast
        ? await this.#sendAll(events, urls, phase, run)
        : await this.#sendFirst(events, urls, phase, run);
      if (run.aborted) {
        return;
      }
      this.#isUploading = false;
      if (!isSent) {
        this.#halt();
        this.#events = [];
        this.#urls.clear();
        return;
      }
      this.#remember(phase);
      if (this.#isEnding) {
        this.#upload(true);
      }
    };
    void this.#parts.transport.track(work());
  }
  #remember(phase: Phase) {
    const { cookies, settings } = this.#parts;
    if (this.#session && phase !== "END") {
      const lifetime = settings.number("sessionCookieTTL");
      cookies.set(recordingCookie, this.#session, lifetime);
    } else {
      cookies.remove(recordingCookie);
    }
  }
  async #payload(events: RecordedEvent[], urls: string[], phase: Phase) {
    const body: Fields = Object.fromEntries([
      ["events", await compressed(events)],
      ["eventType", phase],
      ["eventCount", events.length],
      ["eventTime", new Date().toISOString()],
      ["userAgent", navigator.userAgent],
      ["urls", urls.length > 0 ? urls : [this.#rules.pageUrl()]],
      ["viewportWidth", window.innerWidth],
      ["viewportHeight", window.innerHeight],
      ["screenWidth", window.screen.width],
      ["screenHeight", window.screen.height],
    ]);
    const isFitting =
      events.length <= 1 || JSON.stringify(body).length <= largestUpload;
    return { body, isFitting };
  }
  async #send(body: Fields, run: AbortSignal) {
    const { settings, transport, visitor } = this.#parts;
    if (run.aborted) {
      return false;
    }
    const { ai, p: product, s: session, v: id } = visitor.facts;
    const text = await transport.readText(settings.recording, {
      body,
      headers: { "Content-Encoding": "gzip" },
      parameters: Object.fromEntries([
        ["p", product],
        ["v", id],
        ["ai", ai],
        ["s", session],
      ]),
    });
    return text !== undefined;
  }
  /** Send as many events as fit. The others wait for the next upload. */
  async #sendFirst(
    events: RecordedEvent[],
    urls: string[],
    phase: Phase,
    run: AbortSignal
  ): Promise<boolean> {
    const { body, isFitting } = await this.#payload(events, urls, phase);
    if (isFitting) {
      return await this.#send(body, run);
    }
    if (run.aborted) {
      return false;
    }
    const half = Math.floor(events.length / 2);
    this.#events.unshift(...events.slice(half));
    for (const url of urls) {
      this.#urls.add(url);
    }
    return await this.#sendFirst(events.slice(0, half), urls, phase, run);
  }
  /** Send all events, in several requests when they are too large for one. */
  async #sendAll(
    events: RecordedEvent[],
    urls: string[],
    phase: Phase,
    run: AbortSignal
  ): Promise<boolean> {
    const { body, isFitting } = await this.#payload(events, urls, phase);
    if (isFitting) {
      return await this.#send(body, run);
    }
    const half = Math.floor(events.length / 2);
    const start = phase === "START" ? "START" : "DELTA";
    return (
      (await this.#sendAll(events.slice(0, half), urls, start, run)) &&
      (await this.#sendAll(events.slice(half), urls, "END", run))
    );
  }
}
