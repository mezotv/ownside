import { later } from "@ownside/core/client";

import { createId, isSampled } from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import { decisionFor, keepDecision } from "./decisions.js";
import { kinds, memberOf } from "./events.js";
import type { RecordedEvent } from "./events.js";
import type { HeatmapSessionRecording } from "./heatmap-session-recording.js";
import { needsConsent, withoutConsent } from "./settings.js";
import type { PageSettings, RecordingSettings } from "./settings.js";

const mostPercent = 100;
const readyMargin = 120;

/** Account administrators open pages with these parameters to test a recording. */
const asks = (parameter: string) => window.location.href.includes(parameter);
const isForced = () =>
  asks("pk_hsr_forcesample=1") || asks("pk_hsr_capturescreen=1");
const isForcedOff = () => asks("pk_hsr_forcesample=0");
const isChosen = (rate: number) =>
  isForced() || (!isForcedOff() && isSampled(rate));

interface Entry extends RecordingSettings {
  id: number;
  sample_rate: number;
}
interface SessionEntry extends Entry {
  isStarted: boolean;
}
const read = (settings: RecordingSettings): Entry => ({
  ...settings,
  id: Math.trunc(Number(settings.id)),
  sample_rate: Math.min(
    Number(settings.sample_rate ?? mostPercent),
    mostPercent
  ),
});
const isOn = (value: RecordingSettings["keystrokes"]) =>
  Boolean(value) && value !== "0";

/** What one tracker records on this page view. Pages see it on the tracker. */
export class TrackerRecording {
  readonly #plugin: HeatmapSessionRecording;
  readonly #tracker: Tracker;
  /** The server's answer names this ID. */
  readonly id = createId();
  enabled = true;
  hasAsked = false;
  hasAnswer = false;
  hadConsent = false;
  isHeld = false;
  isWaiting = false;
  /** Recordings that need consent. */
  restricted: number[] = [];
  requests = 0;
  /** Heatmaps for which Matomo needs the page. */
  #documents: number[] = [];
  #hasSent = false;
  #hasStopped = false;
  #heatmapCount = 0;
  #heatmaps: number[] = [];
  #sessionEntries: SessionEntry[] = [];
  #sessions: number[] = [];
  #waiting: number[] = [];
  #events: Record<"both" | "heatmap" | "session", RecordedEvent[]> = {
    both: [],
    heatmap: [],
    session: [],
  };

  constructor(plugin: HeatmapSessionRecording, tracker: Tracker) {
    this.#plugin = plugin;
    this.#tracker = tracker;
  }

  enable() {
    this.enabled = true;
  }
  disable() {
    this.enabled = false;
  }
  isEnabled() {
    return this.#plugin.isEnabled() && this.enabled;
  }

  get hasHeatmaps() {
    return this.#heatmapCount > 0;
  }
  get hasSessions() {
    return this.#sessionEntries.length > 0;
  }
  waitsFor(id: number) {
    return this.#waiting.includes(id);
  }

  add(audience: "both" | "heatmap" | "session", event: RecordedEvent) {
    this.#events[audience].push(event);
  }
  #forget() {
    this.#events = { both: [], heatmap: [], session: [] };
  }

  /** Start with the settings of an account. */
  addConfig(settings?: PageSettings | null) {
    this.hasAsked = true;
    this.hasAnswer = true;
    if (settings) {
      const { heatmap, heatmaps = [], session, sessions = [] } = settings;
      if (heatmap) {
        this.addHeatmap(heatmap);
      }
      for (const entry of heatmaps) {
        if (!entry.capture_manually) {
          this.addHeatmap(entry);
        }
      }
      for (const entry of session ? [...sessions, session] : sessions) {
        this.#addSession(entry);
      }
    }
    this.#plugin.checkAnswers();
  }

  addHeatmap(settings: RecordingSettings) {
    if (!settings.id) {
      return;
    }
    const entry = read(settings);
    this.#heatmapCount += 1;
    if (entry.id && isChosen(entry.sample_rate) && this.#plugin.allows(entry)) {
      this.#heatmaps.push(entry.id);
      this.#announce("heatmap", entry.id);
      if (
        (entry.getdom && !entry.capture_manually) ||
        asks("pk_hsr_capturescreen=1")
      ) {
        this.#documents.push(entry.id);
      }
    }
  }

  /** Tell Matomo about a recording that starts after the first request. */
  #announce(audience: "heatmap" | "session", id: number) {
    if (this.#hasSent) {
      this.#plugin.record(audience, [
        ["ty", kinds.recordingId],
        ["id", id],
      ]);
    }
  }

  #addSession(settings: RecordingSettings) {
    if (!settings.id) {
      return;
    }
    const entry: SessionEntry = { ...read(settings), isStarted: false };
    this.#sessionEntries.push(entry);
    const decision = decisionFor(this.#tracker, entry.id);
    if (decision === 1 && !isForcedOff()) {
      entry.sample_rate = mostPercent;
      entry.activity = false;
      entry.min_time = 0;
    } else if (
      !isForced() &&
      (decision === 0 || !isChosen(entry.sample_rate))
    ) {
      keepDecision(this.#tracker, entry.id, 0);
      return;
    }
    this.startSessions();
    const wait = Number(entry.min_time ?? 0) * 1000;
    if (wait) {
      this.#plugin.whenReady(() =>
        later(
          this.#plugin.signal,
          Math.max(wait - this.#plugin.elapsed() + readyMargin, 0),
          () => this.startSessions()
        )
      );
    }
  }

  /** Start the recordings whose conditions the visitor meets by now. */
  startSessions() {
    const seconds = Math.round(this.#plugin.elapsed() / 1000);
    for (const entry of this.#sessionEntries) {
      const isEarly =
        Boolean(entry.min_time) && Number(entry.min_time) >= seconds;
      const isIdle = Boolean(entry.activity) && !this.#plugin.isActive();
      if (!entry.isStarted && !isEarly && !isIdle) {
        entry.isStarted = true;
        if (this.#plugin.allows(entry)) {
          if (!isOn(entry.keystrokes)) {
            this.#plugin.disableCaptureKeystrokes();
          }
          this.#sessions.push(entry.id);
          this.#announce("session", entry.id);
          keepDecision(this.#tracker, entry.id, 1);
        }
      }
    }
  }

  #withdraw() {
    const isFree = (id: number) => !this.#waiting.includes(id);
    for (const id of this.#documents.filter((entry) => !isFree(entry))) {
      this.#plugin.waitWithDocument(id);
    }
    this.#documents = this.#documents.filter(isFree);
    if (!this.#heatmaps.every(isFree)) {
      this.#events.heatmap = [];
    }
    if (!this.#sessions.every(isFree)) {
      this.#events.session = [];
    }
    this.#heatmaps = this.#heatmaps.filter(isFree);
    this.#sessions = this.#sessions.filter(isFree);
    this.#sessionEntries = this.#sessionEntries.filter(({ id }) => isFree(id));
  }

  /** Record only what needs no consent until the visitor agrees. */
  holdBackForConsent({ heatmaps, sessions }: PageSettings) {
    this.isWaiting = true;
    this.#waiting = [...needsConsent(heatmaps), ...needsConsent(sessions)];
    this.#withdraw();
    const free = {
      heatmaps: withoutConsent(heatmaps),
      sessions: withoutConsent(sessions),
    };
    if (free.heatmaps.length > 0 || free.sessions.length > 0) {
      this.addConfig(free);
      return;
    }
    this.isHeld = true;
    this.hasAsked = true;
    this.hasAnswer = true;
    this.#forget();
  }

  #stopWithoutConsent() {
    if (
      this.restricted.length === 0 ||
      this.isWaiting ||
      this.#tracker.hasVisitorConsented()
    ) {
      return;
    }
    this.isWaiting = true;
    this.#waiting = [...this.restricted];
    this.#withdraw();
    if (this.#heatmaps.length === 0 && this.#sessions.length === 0) {
      this.isHeld = true;
      this.#forget();
    }
  }

  /** Take everything that Matomo should get now, together with who needs it. */
  take(isLast: boolean, capturesText: boolean) {
    this.#stopWithoutConsent();
    const recordsSessions =
      this.#sessions.length > 0 && this.#plugin.hasDocument;
    const ids = [...this.#heatmaps, ...(recordsSessions ? this.#sessions : [])];
    if (ids.length === 0) {
      return;
    }
    const heatmap = this.#heatmaps.length > 0 ? this.#events.heatmap : [];
    const session = recordsSessions
      ? this.#events.session.filter(
          (event) => capturesText || memberOf(event, "ty") !== kinds.text
        )
      : [];
    const events = [...heatmap, ...session, ...this.#events.both];
    this.#events = {
      both: [],
      heatmap: this.#heatmaps.length > 0 ? [] : this.#events.heatmap,
      session: recordsSessions ? [] : this.#events.session,
    };
    if (isLast && this.#hasSent && !this.#hasStopped && recordsSessions) {
      events.push([["ty", kinds.stop]]);
      this.#hasStopped = true;
    }
    if (events.length === 0) {
      return;
    }
    const documents = this.#documents.splice(0);
    if (documents.length > 0) {
      const page = this.#plugin.readDocument();
      for (const id of documents) {
        events.push([
          ["ty", kinds.heatmapDocument],
          ["dom", page],
          ["id", id],
        ]);
      }
    }
    this.#hasSent = true;
    this.requests += 1;
    return { events, ids };
  }
}
