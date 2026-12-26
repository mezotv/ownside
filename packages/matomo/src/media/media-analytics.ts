import type { Matomo } from "../matomo.js";
import {
  createId,
  PluginTrackers,
  queueCall,
  runAsyncInit,
} from "../plugin-host.js";
import type { Tracker } from "../tracker.js";
import { elementHelpers, urlHelpers } from "./elements.js";
import { htmlPlayer } from "./html-player.js";
import { jwPlayer } from "./jw-player.js";
import { TrackerMedia } from "./limits.js";
import { MediaTracker } from "./media-tracker.js";
import type { MediaType } from "./media-tracker.js";
import { pageTracker } from "./page-tracker.js";
import { host } from "./player-apis.js";
import type { FlowPlayer } from "./player-apis.js";
import { soundCloudPlayer } from "./soundcloud-player.js";
import { vimeoPlayer } from "./vimeo-player.js";
import { youTubePlayer } from "./youtube-player.js";

/** Finds players of one kind and measures them. */
export interface MediaPlayer {
  scanForMedia: (root: Document | Element) => void;
}
type TitleFallback = (element: Element) => string | null | undefined;
type Mark = "hasPlayerInstance" | "playerInstance";

const defaultInterval = 10;
const longestTracking = 3 * 60 * 60 * 1000;
const mostPlays = 50;
const mostHiddenPlays = 15;
const pageDelays = [
  { delay: 300, plays: 10, watched: 1800 },
  { delay: 240, plays: 4, watched: 600 },
  { delay: 120, plays: 2, watched: 300 },
  { delay: 60, plays: Infinity, watched: 60 },
];

/** Measure how visitors watch and listen to media. Pages see it as Matomo.MediaAnalytics. */
export class MediaAnalytics {
  readonly #matomo: Matomo;
  readonly #trackers: PluginTrackers;
  readonly #instances: MediaTracker[] = [];
  readonly #players = new Map<string, MediaPlayer>();
  readonly #loadedAt = Date.now();
  readonly signal: AbortSignal;
  readonly element = elementHelpers;
  readonly mediaType = { AUDIO: "Audio", VIDEO: "Video" } as const;
  readonly url = urlHelpers;
  readonly utils = {
    generateUniqueId: () => createId(),
    getCurrentTime: () => Date.now(),
    getTimeScriptLoaded: () => this.#loadedAt,
    isDocumentOffScreen: () => document.hidden,
    roundTimeToSeconds: (time: number) => Math.round(time / 1000),
  };
  readonly MediaTracker = pageTracker(this);
  #enabled = true;
  #fallback: TitleFallback | undefined;
  #firstRequest: number | undefined;
  #hasPlayed = false;
  #hiddenPlays = 0;
  #hooked = new Set<string>();
  #interval: number | undefined;
  #isStarted = false;
  #limited = true;
  #longest = longestTracking;
  #plays = 0;

  constructor(matomo: Matomo) {
    this.#matomo = matomo;
    this.#trackers = new PluginTrackers(matomo);
    this.signal = matomo.signal;
    this.#players.set("html5", htmlPlayer(this));
    this.#players.set("vimeo", vimeoPlayer(this));
    this.#players.set("youtube", youTubePlayer(this));
    this.#players.set("jwplayer", jwPlayer(this));
    this.#players.set("soundcloud", soundCloudPlayer(this));
  }

  /** Mark an element so that no other player measures it too. */
  claim(element: Element, mark: Mark) {
    // SAFETY: Matomo and custom players share these marks on elements.
    const marked = element as Element & Partial<Record<Mark, boolean>>;
    if (marked[mark]) {
      return false;
    }
    marked[mark] = true;
    this.signal.addEventListener("abort", () => {
      marked[mark] = false;
    });
    return true;
  }

  createTracker(
    player: string,
    type: MediaType,
    resource: string | null | undefined
  ) {
    const tracker = new MediaTracker(this, player, type, resource);
    this.#instances.push(tracker);
    return tracker;
  }

  titleFallback(element: Element) {
    return this.#fallback?.(element);
  }

  applyFallbackTitle(element: Element, tracker: MediaTracker) {
    if (!tracker.getMediaTitle()) {
      const title = this.titleFallback(element);
      if (title) {
        tracker.setMediaTitle(title);
      }
    }
  }

  /** Matomo stops measuring after three hours. */
  isTooOld() {
    this.#firstRequest ??= Date.now();
    return Date.now() - this.#firstRequest > this.#longest;
  }

  /** The time until the first play. Only the first one on a page has it. */
  takeFirstPlay() {
    if (this.#hasPlayed) {
      return;
    }
    this.#hasPlayed = true;
    return Date.now() - this.#loadedAt;
  }

  /** Count a play and tell if the page has played too much. */
  countPlay(isHidden: boolean) {
    this.#plays += 1;
    this.#hiddenPlays += isHidden ? 1 : 0;
    return this.#plays > mostPlays || this.#hiddenPlays > mostHiddenPlays;
  }

  /** Report less often the longer a visitor watches, unless the page sets a time. */
  pingDelay(watched: number) {
    return (
      this.#interval ??
      pageDelays.find(
        (step) => watched >= step.watched || this.#plays > step.plays
      )?.delay ??
      defaultInterval
    );
  }

  sendProgress(request: string) {
    const { list } = this.#trackers;
    for (const tracker of list) {
      if (tracker.MediaAnalytics?.isTrackProgressEnabled()) {
        tracker.queueRequest(request);
      }
    }
    if (list.length === 0) {
      queueCall(this.#matomo, ["trackRequest", request]);
    }
  }

  sendEvent(request: string, name: string, action: string, length: number) {
    const { list } = this.#trackers;
    for (const tracker of list) {
      const settings = tracker.MediaAnalytics;
      if (
        settings?.isTrackEventsEnabled() &&
        !(this.#limited && settings.isOverLimit(name, action, length))
      ) {
        tracker.queueRequest(request);
        settings.count(name, action);
      }
    }
    if (list.length === 0) {
      queueCall(this.#matomo, ["trackRequest", request]);
    }
  }

  /** Look for players in the page or in an element that the page added. */
  scanForMedia(root: Document | Element = document) {
    if (this.#enabled) {
      for (const player of this.#players.values()) {
        player.scanForMedia(root);
      }
    }
  }

  readonly #rescan = () => {
    if (!this.signal.aborted) {
      this.scanForMedia();
    }
  };

  /** Players can appear after the page, once their library is ready. */
  #hookLibraries() {
    if (host().jwplayer && !this.#hooked.has("jwplayer")) {
      this.#hooked.add("jwplayer");
      host().jwplayer?.()?.on?.("ready", this.#rescan);
    }
    if (host().flowplayer && !this.#hooked.has("flowplayer")) {
      this.#hooked.add("flowplayer");
      const follow = (player?: FlowPlayer) => {
        player?.on?.("ready", this.#rescan);
        player?.on?.("load", this.#rescan);
      };
      host().flowplayer?.(follow);
      follow(host().flowplayer?.());
    }
  }

  readonly #scanPage = () => {
    if (this.#trackers.list.length > 0) {
      this.scanForMedia();
      this.#hookLibraries();
    }
  };

  readonly #scanWhenReady = () => {
    this.#matomo.DOM.onReady(this.#scanPage);
    this.#matomo.DOM.onLoad(this.#scanPage);
  };

  /** Matomo starts looking for players once the page's queue has run. */
  start() {
    runAsyncInit("MediaAnalytics");
    this.#isStarted = true;
    this.#scanWhenReady();
    this.#matomo.on("TrackerAdded", this.#scanWhenReady);
  }

  setUp(tracker: Tracker) {
    if (!tracker.MediaAnalytics) {
      tracker.MediaAnalytics = new TrackerMedia(() => this.#enabled);
      this.#matomo.trigger("MediaAnalytics.TrackerInitialized", [tracker]);
    }
  }

  /** A new page view starts new limits. */
  resetLimits() {
    for (const tracker of this.#trackers.list) {
      tracker.MediaAnalytics?.resetCounts();
    }
  }

  /** Send planned updates before the page closes. */
  leave() {
    for (const tracker of this.#instances) {
      if (tracker.hasPendingUpdate) {
        tracker.trackUpdate();
      }
    }
  }

  setPingInterval(seconds: number) {
    if (seconds < 10) {
      throw new RangeError("Ping interval needs to be at least ten seconds");
    }
    this.#interval = Math.trunc(seconds);
  }

  addPlayer(name: string, player: MediaPlayer) {
    this.#players.set(name.toLowerCase(), player);
  }
  removePlayer(name: string) {
    this.#players.delete(name.toLowerCase());
  }

  disableMediaAnalytics() {
    this.#enabled = false;
  }
  enableMediaAnalytics() {
    this.#enabled = true;
  }
  isMediaAnalyticsEnabled() {
    return this.#enabled;
  }

  setMatomoTrackers(trackers: Tracker | Tracker[] | null) {
    this.#trackers.choose(trackers);
    if (trackers && this.#isStarted) {
      this.#scanWhenReady();
    }
  }
  setPiwikTrackers(trackers: Tracker | Tracker[] | null) {
    this.setMatomoTrackers(trackers);
  }
  getMatomoTrackers() {
    return this.#trackers.list;
  }
  getPiwikTrackers() {
    return this.#trackers.list;
  }

  /** Name media that has no title. */
  setMediaTitleFallback(fallback: TitleFallback) {
    this.#fallback = fallback;
  }
  setMaxTrackingTime(seconds: number) {
    this.#longest = Math.trunc(seconds) * 1000;
  }
  enableRateLimit() {
    this.#limited = true;
  }
  disableRateLimit() {
    this.#limited = false;
  }
}

/** Measure video and audio like Matomo's Media Analytics plugin. */
export const mediaAnalytics = (matomo: Matomo) => {
  const media = new MediaAnalytics(matomo);
  matomo.MediaAnalytics = media;
  matomo.addPlugin("MediaAnalytics", {
    log: () => media.resetLimits(),
    unload: () => media.leave(),
  });
  matomo.on("TrackerSetup", (tracker: Tracker) => media.setUp(tracker));
  matomo.on("MatomoInitialized", () => media.start());
};
