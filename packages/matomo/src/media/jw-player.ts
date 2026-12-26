import { absoluteUrl } from "../url.js";
import {
  getFirstParentWithClass,
  getMediaResource,
  hasCssClass,
  isMediaIgnored,
} from "./elements.js";
import type { MediaAnalytics, MediaPlayer } from "./media-analytics.js";
import { host, resourceOf, titleOf } from "./player-apis.js";
import type { JwPlayer } from "./player-apis.js";

const fileOf = (player: JwPlayer) => {
  const item = player.getPlaylistItem?.();
  return resourceOf(item) || item?.file || "";
};

const watch = (media: MediaAnalytics, element: Element) => {
  const outer = getFirstParentWithClass(element, "jwplayer", 3);
  const player = outer && host().jwplayer?.(outer);
  if (
    !player ||
    player.getItem?.() === undefined ||
    !media.claim(element, "hasPlayerInstance")
  ) {
    return;
  }
  const first = fileOf(player);
  const tracker = media.createTracker(
    "jwplayer",
    hasCssClass(element, "jw-flag-media-audio") ? "Audio" : "Video",
    getMediaResource(element, absoluteUrl(first))
  );
  let isPlaying = false;
  let lastSeek: number | undefined;

  const readTitle = () =>
    tracker.setMediaTitle(
      titleOf(player.getPlaylistItem?.()) ||
        media.titleFallback(element) ||
        null
    );
  const readSize = () => {
    tracker.setWidth(player.getWidth());
    tracker.setHeight(player.getHeight());
    tracker.setFullscreen(player.getFullscreen());
  };
  const readTime = () => {
    const position = player.getPosition();
    const length = player.getDuration();
    if (position) {
      tracker.setMediaProgressInSeconds(position);
    }
    if (length) {
      tracker.setMediaTotalLengthInSeconds(length);
    }
  };
  const readItem = () => {
    const file = fileOf(player);
    // Matomo compares with the first item, so later items always start afresh.
    if (first && file && file !== first) {
      tracker.reset();
      tracker.setResource(absoluteUrl(file));
      readTitle();
      readSize();
    }
  };
  const listen = (event: string, listener: () => void) => {
    player.on?.(event, listener);
    media.signal.addEventListener("abort", () => player.off?.(event, listener));
  };
  readTitle();
  readSize();
  if (player.getDuration()) {
    tracker.setMediaTotalLengthInSeconds(player.getDuration());
  }
  listen("play", () => {
    readItem();
    isPlaying = true;
    tracker.play();
  });
  listen("playlistItem", () => {
    readItem();
    if (player.getState() !== "playing") {
      isPlaying = false;
    }
  });
  listen("pause", () => {
    const position = player.getPosition();
    if (!position || position !== player.getDuration()) {
      tracker.pause();
    }
  });
  listen("complete", () => tracker.finish());
  listen("time", () => {
    readTime();
    if (isPlaying) {
      tracker.update();
    } else {
      isPlaying = true;
      tracker.play();
    }
  });
  listen("seek", () => tracker.seekStart());
  listen("seeked", () => {
    readTime();
    tracker.seekFinish();
    const second = Math.trunc(tracker.getMediaProgressInSeconds());
    if (lastSeek !== second) {
      lastSeek = second;
      tracker.trackEvent("seek");
    }
  });
  listen("resize", readSize);
  listen("fullscreen", readSize);
  tracker.trackUpdate();
};

/** Measure JW Players that do not use a video element. */
export const jwPlayer = (media: MediaAnalytics): MediaPlayer => ({
  scanForMedia(root) {
    if (!host().jwplayer) {
      return;
    }
    for (const element of root.querySelectorAll("object.jw-swf")) {
      if (!isMediaIgnored(element)) {
        watch(media, element);
      }
    }
  },
});
