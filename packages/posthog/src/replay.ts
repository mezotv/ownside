import type { Engine } from "./engine.js";
import type { Feature } from "./host.js";
import type { SessionRecordingOptions } from "./options.js";
import { ReplayRecorder } from "./replay-recorder.js";
import {
  isFreshSettings,
  readReplaySettings,
  saveReplaySettings,
} from "./replay-settings.js";
import { activityReason, saveOverride } from "./replay-triggers.js";
import type { Override } from "./replay-triggers.js";
import type { Properties } from "./values.js";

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

  start() {
    this.#update();
  }
  #update() {
    if (!this.#enabled) {
      this.#waiting = undefined;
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
    this.#recorder ??= new ReplayRecorder(this.#engine, () => this.#settings);
    this.#masking = this.#engine.config.session_recording.selectMaskingFn;
    this.#recorder.start();
  }
  onSettings(settings: Properties | undefined) {
    if (settings && "sessionRecording" in settings) {
      this.#store(settings);
      if (settings.sessionRecording === false) {
        this.#recorder?.discard();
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
    this.#recorder?.finish();
  }
  beforeOptOut() {
    this.#recorder?.finish();
    this.#recorder?.stop();
  }
  /** Sessions stopped or started again because the visitor changed their choice. */
  onSessionReplaced() {
    this.#stopRenewal?.();
    this.#recorder?.discard();
    this.#recorder = undefined;
    this.#waiting = undefined;
    const { settings } = this.#engine;
    if (this.#engine.session && settings) {
      this.onSettings(settings);
    }
  }
  discard() {
    this.#recorder?.discard();
  }
  dispose() {
    this.#stopRenewal?.();
    this.#recorder?.discard();
    this.#recorder = undefined;
  }

  override(kind: Override) {
    if (this.#recorder) {
      this.#recorder.force(kind);
    } else {
      saveOverride(this.#engine, kind);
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
