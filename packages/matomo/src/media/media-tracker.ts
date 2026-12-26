import { later } from "@ownside/core/client";

import { createId } from "../plugin-host.js";
import type { Scalar } from "../types.js";
import { encode } from "../url.js";
import type { MediaAnalytics } from "./media-analytics.js";

export type MediaType = "Audio" | "Video";
type Resource = string | null | undefined;

const seconds = (milliseconds: number) => Math.round(milliseconds / 1000);
const whole = (value: number) =>
  Number.isFinite(value) ? Math.trunc(value) : Number.NaN;
const parametersOf = (pairs: (readonly [string, Scalar])[]) =>
  pairs.map(([name, value]) => `${name}=${encode(value)}`).join("&");

const fine = 15;
const coarse = 30;
const coarseFrom = 300;
/** Matomo reports which parts of the media the visitor saw, in steps. */
const segmentOf = (position: number) => {
  const step = position <= coarseFrom ? fine : coarse;
  return Math.max(Math.ceil(position / step) * step, fine);
};

const samePlays = 25;
const sameHiddenPlays = 10;

/** Measure one player. Pages can create these for players that Matomo does not know. */
export class MediaTracker {
  readonly #media: MediaAnalytics;
  readonly playerName: string;
  readonly type: MediaType;
  resource: Resource;
  id = createId();
  disabled = false;
  fullscreen = false;
  height: number | null = null;
  isPaused = false;
  isPlaying = false;
  lastTimeCheck: number | null = null;
  mediaLengthInSeconds = 0;
  mediaProgressInSeconds = 0;
  mediaTitle: string | null = null;
  timeToInitialPlay: number | null = null;
  watchedTime = 0;
  width: number | null = null;
  #cancel: (() => void) | undefined;
  #hiddenPlays = 0;
  #lastProgress = "";
  #plays = 0;
  #reported = new Set<number>();
  #viewed: number[] = [];

  constructor(
    media: MediaAnalytics,
    playerName: string,
    type: MediaType,
    resource: Resource
  ) {
    this.#media = media;
    this.playerName = playerName;
    this.type = type;
    this.resource = resource;
  }

  /** An update is planned. Matomo sends it when the page closes. */
  get hasPendingUpdate() {
    return this.#cancel !== undefined;
  }

  disable() {
    this.disabled = true;
  }

  /** Forget everything because the player shows other media now. */
  reset() {
    this.id = createId();
    this.mediaTitle = null;
    this.timeToInitialPlay = null;
    this.width = null;
    this.height = null;
    this.fullscreen = false;
    this.#stopWaiting();
    this.watchedTime = 0;
    this.lastTimeCheck = null;
    this.isPlaying = false;
    this.isPaused = false;
    this.mediaProgressInSeconds = 0;
    this.mediaLengthInSeconds = 0;
    this.disabled = false;
    this.#plays = 0;
    this.#hiddenPlays = 0;
    this.#viewed = [];
    this.#reported = new Set();
    this.#lastProgress = "";
  }

  setResource(resource: Resource) {
    this.resource = resource;
  }
  getResource() {
    return this.resource;
  }
  setMediaTitle(title: string | null) {
    this.mediaTitle = title;
  }
  getMediaTitle() {
    return this.mediaTitle;
  }
  setWidth(width: number) {
    this.width = Math.trunc(width);
  }
  setHeight(height: number) {
    this.height = Math.trunc(height);
  }
  /** Once the media was in full screen, Matomo keeps reporting it. */
  setFullscreen(fullscreen: boolean) {
    this.fullscreen ||= fullscreen;
  }
  setMediaProgressInSeconds(progress: number) {
    this.mediaProgressInSeconds = progress;
    if (this.isPlaying) {
      this.#viewed.push(progress);
    }
  }
  getMediaProgressInSeconds() {
    return this.mediaProgressInSeconds;
  }
  setMediaTotalLengthInSeconds(length: number) {
    this.mediaLengthInSeconds = length;
  }
  getMediaTotalLengthInSeconds() {
    return this.mediaLengthInSeconds;
  }

  #stopWaiting() {
    this.#cancel?.();
    this.#cancel = undefined;
  }

  /** Plan work. An update before that replaces it. */
  wait(delay: number, task: () => void) {
    this.#cancel = later(this.#media.signal, delay, () => {
      this.#cancel = undefined;
      task();
    });
  }

  get #isExpired() {
    if (!this.disabled && this.#media.isTooOld()) {
      this.disable();
    }
    return this.disabled;
  }

  trackEvent(action: string) {
    if (this.#isExpired) {
      return;
    }
    const name = String(this.mediaTitle || this.resource);
    const request = parametersOf([
      ["e_c", `Media${this.type}`],
      ["e_a", action],
      ["e_n", name],
      ["e_v", whole(Math.round(this.mediaProgressInSeconds))],
      ["ca", 1],
    ]);
    this.#media.sendEvent(request, name, action, this.mediaLengthInSeconds);
  }

  #segments(length: number) {
    const viewed = this.#viewed.filter((at) => at >= 0 && at <= length);
    this.#viewed = [];
    const fresh = [...new Set(viewed.map(segmentOf))].filter(
      (segment) => !this.#reported.has(segment)
    );
    this.#reported = new Set([...this.#reported, ...fresh]);
    return fresh;
  }

  /** Send the state of the player now. */
  trackUpdate() {
    this.#stopWaiting();
    if (this.lastTimeCheck !== null) {
      this.stopWatchedTime();
      this.startWatchedTime();
    }
    const length = this.mediaLengthInSeconds
      ? whole(this.mediaLengthInSeconds)
      : 0;
    const progress =
      length && this.mediaProgressInSeconds > length
        ? length
        : this.mediaProgressInSeconds;
    const watched = seconds(this.watchedTime);
    const segments = this.#segments(length);
    if (this.#isExpired) {
      return;
    }
    const request = parametersOf([
      ["ma_id", this.id],
      ["ma_ti", this.mediaTitle ?? ""],
      ["ma_pn", this.playerName],
      ["ma_mt", this.type],
      ["ma_re", this.resource],
      ["ma_st", this.isPlaying ? watched || 1 : watched],
      ["ma_ps", whole(progress)],
      ["ma_le", this.mediaLengthInSeconds ? length : ""],
      ["ma_ttp", this.timeToInitialPlay ?? ""],
      ["ma_w", this.width || ""],
      ["ma_h", this.height || ""],
      ["ma_fs", this.fullscreen ? 1 : 0],
      ["ma_se", segments.join(",")],
      ["ca", 1],
    ]);
    if (request !== this.#lastProgress) {
      this.#lastProgress = request;
      this.#media.sendProgress(request);
    }
  }

  /** Send the state of the player soon. */
  update() {
    if (!this.hasPendingUpdate) {
      const delay = this.#media.pingDelay(seconds(this.watchedTime));
      this.wait(delay * 1000, () => this.trackUpdate());
    }
  }

  startWatchedTime() {
    this.lastTimeCheck = Date.now();
  }
  stopWatchedTime() {
    if (this.lastTimeCheck !== null) {
      this.watchedTime += Date.now() - this.lastTimeCheck;
      this.lastTimeCheck = null;
    }
  }
  seekStart() {
    if (this.isPlaying) {
      this.stopWatchedTime();
    }
  }
  seekFinish() {
    if (this.isPlaying) {
      this.startWatchedTime();
    }
  }

  play() {
    if (this.isPlaying) {
      return;
    }
    this.isPlaying = true;
    this.setMediaProgressInSeconds(this.mediaProgressInSeconds);
    this.startWatchedTime();
    const waited = this.#media.takeFirstPlay();
    if (waited !== undefined) {
      this.timeToInitialPlay ??= seconds(waited);
    }
    if (this.isPaused) {
      this.isPaused = false;
      this.trackEvent("resume");
    } else {
      this.trackEvent("play");
      this.#plays += 1;
      this.#hiddenPlays += document.hidden ? 1 : 0;
      // Endless playlists and background tabs must not flood the reports.
      if (
        this.#media.countPlay(document.hidden) ||
        this.#plays > samePlays ||
        this.#hiddenPlays > sameHiddenPlays
      ) {
        this.disable();
      }
    }
    this.trackUpdate();
  }

  pause() {
    if (this.isPlaying) {
      this.isPaused = true;
      this.isPlaying = false;
      this.stopWatchedTime();
      this.trackUpdate();
      this.trackEvent("pause");
    }
  }

  finish() {
    this.stopWatchedTime();
    this.trackUpdate();
    this.trackEvent("finish");
    this.id = createId();
    this.timeToInitialPlay = null;
    this.isPlaying = false;
    this.isPaused = false;
    this.watchedTime = 0;
    this.mediaProgressInSeconds = 0;
  }
}
