import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";

import type { Matomo } from "../matomo.js";
import {
  createId,
  PluginTrackers,
  randomBetween,
  runAsyncInit,
} from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import type { Label, PluginContext } from "../types.js";
import { readDecisions } from "./decisions.js";
import { DomMirror } from "./dom-mirror.js";
import { encodeEvents, kinds, memberOf } from "./events.js";
import type { Audience, RecordedEvent } from "./events.js";
import { documentHeight, shareOfPage, windowSize } from "./geometry.js";
import { InputRecorder } from "./input-recorder.js";
import { NodeOrder } from "./node-order.js";
import { needsConsent, parseSettings } from "./settings.js";
import type {
  AssignedSettings,
  PageSettings,
  RecordingSettings,
} from "./settings.js";
import { Stylesheets } from "./stylesheets.js";
import { TrackerRecording } from "./tracker-recording.js";

type Trigger = (settings: RecordingSettings) => boolean;
const always: Trigger = () => true;

const minute = 60_000;
const longestTime = 30 * minute;
const defaultTime = 15 * minute;
const extraTime = 5 * minute;
/** A recording with so few requests can go on for longer. */
const fewRequests = 10;
const defaultTextLength = 500;
const requestDelay = 10;

const robots =
  /alexa|baidu|bing|bot|crawler|crawling|curl|duckduckgo|facebookexternalhit|feedburner|google web preview|linkdex|nagios|pingdom|postrank|slurp|spider|wget|yahoo!|yandex/iu;
/** Robots, page caches and administrators who look at an overlay are not visitors. */
const isExcluded = () =>
  robots.test(navigator.userAgent) ||
  window.location.hostname === "cc.bingj.com" ||
  window.location.hostname.includes(".googleusercontent.com") ||
  document.referrer.includes("module=Overlay&action=startOverlaySession");
const decodedAddress = () => {
  try {
    return decodeURIComponent(window.location.href);
  } catch {
    return window.location.href;
  }
};

/** Record pages for heatmaps and session recordings. Pages see it as Matomo.HeatmapSessionRecording. */
export class HeatmapSessionRecording {
  readonly #given: PageSettings | undefined;
  readonly #inputs: InputRecorder;
  readonly #matomo: Matomo;
  readonly #order = new NodeOrder();
  readonly #stylesheets: Stylesheets;
  readonly #startHeight = windowSize().height;
  readonly #timers = new Map<Tracker, () => void>();
  readonly #trackers: PluginTrackers;
  readonly signal: AbortSignal;
  /** Matomo's settings script passes its answer to this. */
  readonly configuration = {
    assign: (settings: AssignedSettings) => this.#assign(settings),
  };
  /** Events from before Matomo has started. */
  #early: [Audience, RecordedEvent][] | undefined = [];
  #capturesText = true;
  #document: string | undefined;
  #hasClicked = false;
  #hasScrolled = false;
  #isEnabled = !isExcluded();
  /** The account has nothing to record on this page. */
  #isIdle = false;
  #isLoaded = false;
  #lastActivity = 0;
  #longestText = defaultTextLength;
  #longestTime = defaultTime;
  #mirror: DomMirror | undefined;
  #recordsMovements = true;
  #splitsPageViews = true;
  #start = 0;
  #trigger = always;
  #usesTrackerUrl = false;
  #view = createId();
  #waitingDocuments = new Set<number>();

  constructor(matomo: Matomo, given?: PageSettings) {
    this.#matomo = matomo;
    this.#given = given;
    this.signal = matomo.signal;
    this.#trackers = new PluginTrackers(matomo);
    this.#stylesheets = new Stylesheets(this.signal, (audience, event) =>
      this.record(audience, event)
    );
    this.#inputs = new InputRecorder({
      capturesText: () => this.#capturesText,
      elapsed: () => this.elapsed(),
      longestText: () => this.#longestText,
      onActivity: (kind) => this.#onActivity(kind),
      record: (audience, event) => this.record(audience, event),
      recordsMovements: () => this.#recordsMovements,
      signal: this.signal,
    });
    matomo.DOM.onReady(() => {
      this.#start = Date.now();
    });
  }

  elapsed() {
    return this.#start && Date.now() - this.#start;
  }
  whenReady(task: () => void) {
    this.#matomo.DOM.onReady(task);
  }
  allows(settings: RecordingSettings) {
    return this.#trigger(settings);
  }
  waitWithDocument(id: number) {
    this.#waitingDocuments.add(id);
  }
  get hasDocument() {
    return this.#document !== undefined;
  }

  get #recordings() {
    return this.#trackers.list.flatMap((tracker) => {
      const recording = tracker.HeatmapSessionRecording;
      return recording ? [{ recording, tracker }] : [];
    });
  }

  #onActivity(kind: "click" | "scroll") {
    if (kind === "click" ? this.#hasClicked : this.#hasScrolled) {
      return;
    }
    this.#hasClicked ||= kind === "click";
    this.#hasScrolled ||= kind === "scroll";
    for (const { recording } of this.#recordings) {
      recording.startSessions();
    }
  }
  /** Short pages cannot scroll, so a click is enough there. */
  isActive() {
    this.#hasScrolled ||= documentHeight() <= windowSize().height;
    return this.#hasClicked && this.#hasScrolled;
  }

  record(audience: Audience, event: RecordedEvent) {
    if (this.#early) {
      this.#early.push([audience, event]);
      return;
    }
    const time = Number(memberOf(event, "ti") ?? 0);
    for (const { recording } of this.#recordings) {
      if (recording.isEnabled() && !recording.isHeld) {
        if (memberOf(event, "ty") !== kinds.mutation) {
          this.#lastActivity = Math.max(this.#lastActivity, time);
        }
        recording.add(audience, event);
      }
    }
  }

  #createMirror() {
    return new DomMirror({
      capturesText: () => this.#capturesText,
      order: this.#order,
      stylesheets: this.#stylesheets,
    });
  }
  /** The page as it was when the recording started, or as it is now. */
  readDocument() {
    this.#document ??= this.#createMirror().readDocument();
    return this.#document;
  }

  #isOver({ requests }: TrackerRecording) {
    const elapsed = this.elapsed();
    if (elapsed > longestTime) {
      return true;
    }
    if (elapsed <= this.#longestTime) {
      return false;
    }
    const isBusy =
      this.#lastActivity > 0 && elapsed < minute + this.#lastActivity;
    if (requests <= fewRequests || isBusy) {
      this.#longestTime = elapsed + extraTime;
      return false;
    }
    return true;
  }

  #send(tracker: Tracker, isLeaving = false) {
    const recording = tracker.HeatmapSessionRecording;
    if (!this.#isLoaded || !recording?.isEnabled()) {
      return;
    }
    const isLast = !isLeaving && this.#isOver(recording);
    const taken = recording.take(isLast, this.#capturesText);
    if (!taken) {
      return;
    }
    const ids = taken.ids.map((id) => `&hsr_ids[]=${id}`).join("");
    const { height, width } = windowSize();
    tracker.trackRequest(
      `hsr_vid=${this.#view}${encodeEvents(taken.events)}${ids}&hsr_vw=${width}&hsr_vh=${height}&hsr_ti=${this.elapsed()}&hsr_smp=${this.#inputs.lowest}&hsr_fyp=${shareOfPage(this.#startHeight)}&ca=1`,
      null,
      null,
      "HeatmapSessionRecording"
    );
    if (isLast) {
      this.disable();
    }
  }

  #startSending() {
    for (const { tracker } of this.#recordings) {
      if (!this.#timers.has(tracker)) {
        const delay = randomBetween(10_250, 11_250);
        this.#timers.set(
          tracker,
          every(this.signal, delay, () => this.#send(tracker))
        );
        this.#send(tracker);
      }
    }
  }
  #stopSending() {
    for (const stop of this.#timers.values()) {
      stop();
    }
    this.#timers.clear();
  }

  #startMirror() {
    if (this.#mirror) {
      return;
    }
    this.#inputs.startFields();
    this.#mirror = this.#createMirror();
    const page = this.#mirror.readDocument();
    this.#document ??= page;
    this.record("session", [
      ["ty", kinds.document],
      ["ti", 0],
      ["te", page],
    ]);
    this.#mirror.observe((changes) =>
      this.record("session", [
        ["ti", this.elapsed()],
        ["ty", kinds.mutation],
        ["te", changes],
      ])
    );
  }
  #stopMirror() {
    this.#inputs.stopFields();
    this.#mirror?.disconnect();
    this.#mirror = undefined;
    this.#document = undefined;
  }

  /** Ask Matomo which recordings run on this page. */
  #fetch() {
    let asked = 0;
    for (const { recording, tracker } of this.#recordings) {
      if (
        !tracker.hasConsent() ||
        recording.hasAsked ||
        !recording.isEnabled()
      ) {
        continue;
      }
      const base = tracker.getPiwikUrl();
      if (!base || !tracker.getSiteId()) {
        recording.disable();
        recording.hasAnswer = true;
        continue;
      }
      recording.hasAsked = true;
      recording.hadConsent = tracker.hasVisitorConsented();
      asked += 1;
      const page = this.#usesTrackerUrl
        ? tracker.getCurrentUrl()
        : decodedAddress();
      const decisions = readDecisions(tracker)
        .map(({ id, value }) => `&hsr${id}=${value}`)
        .join("");
      const address = `${base}${base.endsWith("/") ? "" : "/"}plugins/HeatmapSessionRecording/configs.php?idsite=${encodeURIComponent(tracker.getSiteId())}&trackerid=${recording.id}&url=${encodeURIComponent(page)}${decisions}`;
      later(this.signal, requestDelay, () => {
        if (this.#given) {
          this.#assign({
            ...this.#given,
            idsite: tracker.getSiteId(),
            trackerid: recording.id,
          });
        } else {
          this.#request(address, recording);
        }
      });
    }
    if (asked === 0) {
      this.checkAnswers();
    }
  }

  async #request(address: string, recording: TrackerRecording) {
    try {
      const response = await fetch(address, { signal: this.signal });
      if (!response.ok) {
        throw new Error(`Matomo answered with status ${response.status}`);
      }
      const settings = parseSettings(await response.text());
      if (settings && !this.signal.aborted) {
        this.#assign(settings);
      }
    } catch {
      recording.disable();
      recording.hasAnswer = true;
      this.checkAnswers();
    }
  }

  #assign(settings: AssignedSettings) {
    const found = this.#recordings.find(
      ({ recording, tracker }) =>
        String(tracker.getSiteId()) === String(settings.idsite) &&
        recording.id === settings.trackerid
    );
    if (found) {
      const { recording, tracker } = found;
      const { consent_required: isRestricted, heatmaps, sessions } = settings;
      if (isRestricted) {
        recording.restricted = [
          ...needsConsent(heatmaps),
          ...needsConsent(sessions),
        ];
      }
      if (isRestricted && !tracker.hasVisitorConsented()) {
        recording.holdBackForConsent(settings);
      } else if (isRestricted && !recording.hadConsent) {
        // The visitor agreed after the request, so Matomo has to answer again.
        this.setNewPageView(true);
        return;
      } else {
        recording.addConfig(settings);
      }
    }
    this.checkAnswers();
  }

  /** Stop when the account has nothing to record here. */
  checkAnswers() {
    const all = this.#recordings.map(({ recording }) => recording);
    if (
      this.#trackers.list.length === 0 ||
      all.some((recording) => !recording.hasAnswer)
    ) {
      return;
    }
    if (all.some((recording) => recording.hasSessions)) {
      return;
    }
    if (all.some((recording) => recording.hasHeatmaps)) {
      this.#matomo.DOM.onLoad(() => {
        later(this.signal, 20, () => this.#stopMirror());
      });
    } else {
      this.disable();
      this.#isIdle = true;
    }
  }

  setUp(tracker: Tracker) {
    tracker.HeatmapSessionRecording ??= new TrackerRecording(this, tracker);
  }

  start() {
    runAsyncInit("HeatmapSessionRecording");
    const early = this.#early ?? [];
    this.#early = undefined;
    for (const [audience, event] of early) {
      this.record(audience, event);
    }
    this.#matomo.DOM.onLoad(() => {
      this.#isLoaded = true;
      later(this.signal, requestDelay, () => {
        if (this.#isEnabled && this.#trackers.list.length > 0) {
          this.enable();
        }
      });
    });
    if (this.#isEnabled || this.#isIdle) {
      this.#fetch();
    }
    this.#matomo.on("TrackerAdded", () => {
      if (this.#isEnabled) {
        this.#fetch();
      } else if (this.#isIdle) {
        this.enable();
      }
    });
  }

  /** A second page view on the same page starts a new recording. */
  onPageView({ tracker }: PluginContext) {
    if (
      this.#splitsPageViews &&
      Number(tracker?.getNumTrackedPageViews()) > 1
    ) {
      later(this.signal, requestDelay, () => this.setNewPageView(true));
    }
  }

  onConsent(tracker?: Tracker) {
    later(this.signal, 0, () => {
      if (
        tracker?.HeatmapSessionRecording?.isWaiting &&
        tracker.hasVisitorConsented()
      ) {
        const waiting = this.#waitingDocuments;
        this.setNewPageView(true);
        for (const id of waiting) {
          this.captureInitialDom(id);
        }
      }
    });
  }

  leave() {
    if (!isExcluded()) {
      this.#stopSending();
      for (const tracker of this.#trackers.list) {
        this.#send(tracker, true);
      }
    }
  }

  /** Start recording. Pass settings to use them instead of the account's. */
  enable(settings?: PageSettings | boolean) {
    if (isExcluded()) {
      return;
    }
    this.#isEnabled = true;
    this.#isIdle = false;
    if (settings === undefined || settings === true) {
      this.#fetch();
    } else if (settings) {
      for (const { recording } of this.#recordings) {
        recording.addConfig(settings);
      }
    }
    this.#inputs.start();
    this.#startMirror();
    this.#startSending();
  }

  /** Send what is recorded and stop. */
  disable() {
    if (isExcluded()) {
      return;
    }
    for (const tracker of this.#trackers.list) {
      this.#send(tracker, true);
    }
    this.#isIdle = false;
    this.#isEnabled = false;
    this.#inputs.stop();
    this.#stopMirror();
    this.#stopSending();
  }
  isEnabled() {
    return this.#isEnabled;
  }

  /** Start a new recording, for example when an app shows another page. */
  setNewPageView(settings?: PageSettings | boolean) {
    if (isExcluded()) {
      return;
    }
    const isRecording = this.#isEnabled;
    if (isRecording) {
      this.disable();
    }
    this.#view = createId();
    this.#start = Date.now();
    this.#early &&= [];
    this.#waitingDocuments = new Set();
    this.#hasClicked = false;
    this.#hasScrolled = false;
    for (const tracker of this.#trackers.list) {
      const wasEnabled = tracker.HeatmapSessionRecording?.enabled ?? true;
      const recording = new TrackerRecording(this, tracker);
      recording.enabled = wasEnabled;
      tracker.HeatmapSessionRecording = recording;
    }
    if (isRecording || this.#isIdle) {
      this.enable(settings);
    }
  }
  getIdView() {
    return this.#view;
  }

  /** Take the page for a heatmap now, for heatmaps that wait for this call. */
  captureInitialDom(heatmap?: Label) {
    if (!heatmap) {
      return;
    }
    const id = Math.trunc(Number(heatmap));
    for (const { recording, tracker } of this.#recordings) {
      if (this.#isIdle && !isExcluded()) {
        this.#isEnabled = true;
        recording.enable();
      }
      if (tracker.hasConsent() && recording.isEnabled()) {
        if (recording.isHeld || recording.waitsFor(id)) {
          this.waitWithDocument(id);
        } else {
          recording.addHeatmap({
            capture_manually: false,
            getdom: true,
            id,
            sample_rate: 100,
          });
        }
      }
    }
  }

  enableRecordMovements() {
    this.#recordsMovements = true;
  }
  disableRecordMovements() {
    this.#recordsMovements = false;
  }
  isRecordingMovements() {
    return this.#recordsMovements;
  }
  enableAutoDetectNewPageView() {
    this.#splitsPageViews = true;
  }
  disableAutoDetectNewPageView() {
    this.#splitsPageViews = false;
  }
  isAutoDetectingNewPageViews() {
    return this.#splitsPageViews;
  }
  enableCaptureKeystrokes() {
    this.#capturesText = true;
  }
  disableCaptureKeystrokes() {
    this.#capturesText = false;
  }
  /** Look for recordings of the address that the page set, not the real one. */
  matchTrackerUrl() {
    this.#usesTrackerUrl = true;
    return true;
  }
  /** Decide for each recording if it may start. */
  setTrigger(trigger: Trigger) {
    if (!isCallable(trigger)) {
      throw new TypeError("trigger needs to be a method");
    }
    this.#trigger = trigger;
  }
  setMaxCaptureTime(seconds: number) {
    this.#longestTime = Math.min(Math.trunc(seconds) * 1000, longestTime);
  }
  setMaxTextInputLength(length: number) {
    this.#longestText = length;
  }

  setMatomoTrackers(trackers: Tracker | Tracker[] | null) {
    this.#trackers.choose(trackers);
    if (trackers === null) {
      return;
    }
    for (const tracker of this.#trackers.list) {
      this.setUp(tracker);
    }
    if (!this.#early) {
      if (this.#isIdle) {
        this.enable();
      } else if (this.#isEnabled) {
        this.#fetch();
      }
    }
  }
  setPiwikTrackers(trackers: Tracker | Tracker[] | null) {
    this.setMatomoTrackers(trackers);
  }

  dispose() {
    this.#stopMirror();
    this.#inputs.stop();
    this.#stopSending();
  }
}

/**
 * Record heatmaps and sessions with these settings. Without settings, Matomo's server
 * decides what to record.
 */
export const heatmapSessionRecordingWith =
  (settings?: PageSettings) => (matomo: Matomo) => {
    const plugin = new HeatmapSessionRecording(matomo, settings);
    matomo.HeatmapSessionRecording = plugin;
    matomo.addPlugin("HeatmapSessionRecording", {
      log: (context) => plugin.onPageView(context),
      unload: () => plugin.leave(),
    });
    matomo.signal.addEventListener("abort", () => plugin.dispose());
    matomo.on("TrackerSetup", (tracker: Tracker) => plugin.setUp(tracker));
    matomo.on("ConsentGiven", (tracker?: Tracker) => plugin.onConsent(tracker));
    matomo.on("MatomoInitialized", () => plugin.start());
  };

/** Record pages like Matomo's Heatmap and Session Recording plugin. */
export const heatmapSessionRecording = heatmapSessionRecordingWith();
