import type { Engine } from "./engine.js";
import { watchAddress } from "./history.js";
import type { Feature } from "./host.js";
import type { SessionRecordingOptions } from "./options.js";
import { matchesPattern } from "./property-match.js";
import { stored } from "./property-names.js";
import type { ReplayRecorder } from "./replay-recorder.js";
import {
  isFreshSettings,
  readReplaySettings,
  saveReplaySettings,
} from "./replay-settings.js";
import {
  groupMatchKey,
  matchesGroupEvent,
  matchesGroupUrl,
} from "./replay-start.js";
import type { Override, ReplayStart } from "./replay-start.js";
import { recordOf } from "./values.js";
import type { Properties } from "./values.js";

const activityReason = (reason?: string) =>
  reason && /^[\w.-]{1,64}$/u.test(reason) ? reason : undefined;

type Waiting = "awaiting_config" | "missing_config";
const sessionDetails = [
  "$sdk_debug_recording_script_not_loaded",
  "$sdk_debug_replay_stale_config",
  "$sdk_debug_replay_event_trigger_status",
  "$sdk_debug_replay_linked_flag_trigger_status",
  "$sdk_debug_replay_matched_recording_trigger_groups",
  "$sdk_debug_replay_pending_trigger_conditions",
  "$sdk_debug_replay_remote_trigger_matching_config",
  "$sdk_debug_replay_trigger_groups_count",
  "$sdk_debug_replay_url_trigger_status",
];

/** Decide when session replay runs. */
export class Replay implements Feature {
  readonly #engine: Engine;
  #recorder: ReplayRecorder | undefined;
  #loading: PromiseWithResolvers<void> | undefined;
  #stopUrls: (() => void) | undefined;
  #stopListening: (() => void) | undefined;
  #pending: ReplayStart | undefined;
  #waiting: Waiting | undefined;
  #stopRenewal: (() => void) | undefined;
  #activeAt = 0;
  /** The function that the running recording was started with. */
  #masking: SessionRecordingOptions["selectMaskingFn"];

  constructor(engine: Engine) {
    this.#engine = engine;
    engine.replayDetails = () => this.#details;
  }
  get #settings() {
    return readReplaySettings(this.#engine.persistence);
  }
  get #enabled() {
    const { config, consent, session } = this.#engine;
    return (
      session !== undefined &&
      config.cookieless_mode !== "always" &&
      !config.disable_session_recording &&
      !consent.optedOut &&
      this.#settings?.enabled === true
    );
  }
  get started() {
    return this.#recorder?.started ?? false;
  }
  get #details(): Properties {
    const { config, consent, session, sessionStore } = this.#engine;
    if (!session || config.cookieless_mode === "always") {
      return {};
    }
    const off =
      config.disable_session_recording ||
      consent.optedOut ||
      this.#settings?.enabled === false;
    if (off) {
      return { $recording_status: "disabled" };
    }
    const known = Object.fromEntries(
      sessionDetails
        .map((name) => [name, sessionStore.get(name)] as const)
        .filter(([, value]) => value !== undefined)
    );
    return {
      ...known,
      ...(this.#recorder?.details ?? {
        $recording_status: this.#waiting ?? "disabled",
      }),
    };
  }

  get beforeFlags() {
    return this.#loading?.promise;
  }
  start() {
    this.#update();
  }
  #update() {
    if (!this.#enabled) {
      this.#waiting = undefined;
      if (
        this.#engine.config.disable_session_recording ||
        this.#engine.consent.optedOut ||
        this.#engine.settings?.sessionRecording !== undefined ||
        !this.#engine.session
      ) {
        this.#cancelLoad();
      }
      this.#recorder?.stop();
      return;
    }
    if (this.started) {
      return;
    }
    const settings = this.#settings;
    if (!settings || !isFreshSettings(settings)) {
      this.#waiting ??= "awaiting_config";
      this.#engine.load(true);
      return;
    }
    this.#waiting = undefined;
    if (this.#recorder) {
      this.#startRecorder(this.#recorder);
      return;
    }
    if (this.#loading) {
      this.#observeUrls();
      return;
    }
    const load: PromiseWithResolvers<void> = Promise.withResolvers();
    this.#loading = load;
    this.#stopListening = this.#engine.events.on(
      "captured",
      ({ event, properties }) => {
        const rules = this.#settings;
        if (!rules?.enabled) {
          return;
        }
        if (rules.groups.length === 0) {
          if (rules.eventTriggers.includes(event)) {
            this.#pendingStart().projectMatches.set(`event:${event}`, {
              kind: "event",
              rule: event,
            });
          }
          return;
        }
        const person = recordOf(
          this.#engine.persistence.get(stored.personProperties)
        );
        for (const group of rules.groups) {
          if (matchesGroupEvent(group, event, properties, person)) {
            this.#pendingStart().eventGroups.add(groupMatchKey(group, "event"));
          }
        }
      }
    );
    this.#observeUrls();
    void this.#loadRecorder(load);
  }
  #observeUrls() {
    const rules = this.#settings;
    if (
      rules &&
      (rules.urlTriggers.length ||
        rules.groups.some((group) => group.urls.length))
    ) {
      this.#stopUrls ??= watchAddress(() => this.#rememberUrl());
      this.#rememberUrl();
    } else {
      this.#stopUrls?.();
      this.#stopUrls = undefined;
    }
  }
  #rememberUrl() {
    const rules = this.#settings;
    if (!rules?.enabled) {
      return;
    }
    const url = this.#engine.pageUrl;
    if (rules.groups.length === 0) {
      for (const rule of rules.urlTriggers) {
        if (matchesPattern(url, rule)) {
          this.#pendingStart().projectMatches.set(`url:${rule}`, {
            kind: "url",
            rule,
          });
        }
      }
      return;
    }
    const person = recordOf(
      this.#engine.persistence.get(stored.personProperties)
    );
    for (const group of rules.groups) {
      if (matchesGroupUrl(group, url, person)) {
        this.#pendingStart().urlGroups.add(groupMatchKey(group, "url"));
      }
    }
  }
  #pendingStart() {
    const sessionId = this.#engine.session?.check(true).sessionId ?? "";
    if (this.#pending?.sessionId !== sessionId) {
      this.#pending = {
        eventGroups: new Set(),
        overrides: new Set(),
        projectMatches: new Map(),
        sessionId,
        urlGroups: new Set(),
      };
    }
    return this.#pending;
  }
  #cancelLoad() {
    this.#stopUrls?.();
    this.#stopUrls = undefined;
    this.#stopListening?.();
    this.#stopListening = undefined;
    this.#pending = undefined;
    this.#loading?.resolve();
    this.#loading = undefined;
  }
  #startRecorder(recorder: ReplayRecorder) {
    const pending = this.#pending;
    this.#cancelLoad();
    this.#masking = this.#engine.config.session_recording.selectMaskingFn;
    recorder.start(undefined, pending);
  }
  async #loadRecorder(load: PromiseWithResolvers<void>) {
    try {
      const { ReplayRecorder } = await import("./replay-recorder.js");
      if (
        this.#loading !== load ||
        this.#engine.signal.aborted ||
        !this.#enabled
      ) {
        return;
      }
      this.#recorder = new ReplayRecorder(this.#engine, () => this.#settings);
      this.#startRecorder(this.#recorder);
    } catch (error) {
      if (this.#loading === load || this.#recorder) {
        this.#engine.log.error("Could not load session replay.", String(error));
      }
    } finally {
      if (this.#loading === load) {
        this.#cancelLoad();
      }
    }
  }
  onSettings(settings: Properties | undefined) {
    if (settings && "sessionRecording" in settings) {
      this.#store(settings);
      if (settings.sessionRecording === false) {
        this.discard();
        return;
      }
    } else if (this.#waiting === "awaiting_config") {
      this.#waiting = "missing_config";
      this.#engine.registerForSession({ $sdk_debug_replay_stale_config: true });
      return;
    }
    this.#update();
  }
  /** Save the settings again for each new session, because they expire after an hour. */
  #store(settings: Properties) {
    const save = () =>
      saveReplaySettings(
        this.#engine.persistence,
        settings,
        this.#engine.config.session_recording.sampleRate
      );
    save();
    this.#stopRenewal?.();
    this.#stopRenewal = this.#engine.session?.onChange(save);
  }
  onOptions() {
    const { selectMaskingFn: masking } = this.#engine.config.session_recording;
    if (this.started && masking !== this.#masking) {
      this.#recorder?.stop();
    }
    this.#update();
  }
  beforeReset() {
    this.#pending = undefined;
    this.#recorder?.finish();
  }
  beforeOptOut() {
    this.#recorder?.finish();
    this.#recorder?.stop();
  }
  /** Sessions stopped or started again because the visitor changed their choice. */
  onSessionReplaced() {
    this.#stopRenewal?.();
    this.#cancelLoad();
    this.#recorder?.discard();
    this.#recorder = undefined;
    this.#waiting = undefined;
    const { settings } = this.#engine;
    if (this.#engine.session && settings) {
      this.onSettings(settings);
    }
  }
  discard() {
    this.#cancelLoad();
    this.#recorder?.discard();
  }
  dispose() {
    this.#stopRenewal?.();
    this.#cancelLoad();
    this.#recorder?.discard();
    this.#recorder = undefined;
  }

  override(kind: Override) {
    if (this.#recorder?.started) {
      this.#recorder.force(kind);
    } else if (this.#engine.capturing && !this.#engine.consent.optedOut) {
      this.#pendingStart().overrides.add(kind);
    }
  }
  /** Count activity that the page itself noticed, at most once a second. */
  markActivity(reason?: string) {
    const { capturing, consent, session } = this.#engine;
    const now = Date.now();
    if (
      !session ||
      !capturing ||
      consent.cookieless ||
      document.visibilityState !== "visible" ||
      (now >= this.#activeAt && now - this.#activeAt < 1000)
    ) {
      return;
    }
    this.#activeAt = now;
    session.check();
    this.#recorder?.custom("$user_activity", {
      reason: activityReason(reason),
    });
  }
}
