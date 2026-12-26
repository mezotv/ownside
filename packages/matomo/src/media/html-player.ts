import { absoluteUrl } from "../url.js";
import {
  getFirstParentWithClass,
  getMediaResource,
  getMediaTitle,
  hasCssClass,
  isFullscreen,
  isMediaIgnored,
} from "./elements.js";
import type { MediaAnalytics, MediaPlayer } from "./media-analytics.js";
import type { MediaType } from "./media-tracker.js";
import {
  applyPlayerTitle,
  applyPlaylistResource,
  host,
} from "./player-apis.js";

const firstUpdate = 1500;

/** Name the library that controls an element. */
const playerOf = (element: HTMLMediaElement, type: MediaType) => {
  if (host().paella?.opencast) {
    return "paella-opencast";
  }
  if (getFirstParentWithClass(element, "video-js", 1)) {
    return "video.js";
  }
  if (hasCssClass(element, "jw-video")) {
    return "jwplayer";
  }
  return getFirstParentWithClass(element, "flowplayer", 3)
    ? "flowplayer"
    : `html5${type.toLowerCase()}`;
};

const isLooped = (element: HTMLMediaElement) =>
  element.loop && element.autoplay && element.muted;
const isStopped = (element: HTMLMediaElement) =>
  element.paused || element.ended;

const watch = (
  media: MediaAnalytics,
  element: HTMLMediaElement,
  type: MediaType
) => {
  if (!media.claim(element, "hasPlayerInstance")) {
    return;
  }
  const isVideo = element instanceof HTMLVideoElement;
  const player = playerOf(element, type);
  const isAudioPlayer =
    player === "jwplayer" &&
    getFirstParentWithClass(element, "jw-flag-media-audio") !== null;
  const tracker = media.createTracker(
    player,
    isAudioPlayer ? "Audio" : type,
    getMediaResource(element, absoluteUrl(element.currentSrc))
  );
  const isBackground = isLooped(element);
  let source = element.currentSrc;
  let isPlaying = false;
  let isDescribed = false;
  let lastSeek = element.loop ? 0 : undefined;

  const readLength = () => {
    if (element.duration) {
      tracker.setMediaTotalLengthInSeconds(element.duration);
    }
  };
  const readProgress = () =>
    tracker.setMediaProgressInSeconds(element.currentTime);
  const readSize = () => {
    if (!isVideo) {
      return;
    }
    const outer =
      player === "jwplayer"
        ? getFirstParentWithClass(element, "jwplayer")
        : undefined;
    const width =
      outer?.clientWidth ?? (element.videoWidth || element.clientWidth);
    const height =
      outer?.clientHeight ?? (element.videoHeight || element.clientHeight);
    if (width) {
      tracker.setWidth(width);
    }
    if (height) {
      tracker.setHeight(height);
    }
    tracker.setFullscreen(isFullscreen(outer ?? element));
  };
  const readTitle = (previous?: string | null) => {
    const title = getMediaTitle(element);
    if (title && title !== previous) {
      tracker.setMediaTitle(title);
    } else {
      applyPlayerTitle(element, tracker);
      media.applyFallbackTitle(element, tracker);
    }
  };
  const readSource = () => {
    const { currentSrc } = element;
    if (!source || !currentSrc || source === currentSrc) {
      source ||= currentSrc;
      return;
    }
    source = currentSrc;
    const previous = tracker.getMediaTitle();
    isPlaying = false;
    tracker.reset();
    tracker.setResource(absoluteUrl(source));
    tracker.setMediaTitle("");
    readTitle(previous);
    applyPlaylistResource(element, tracker);
    readLength();
  };
  const refresh = () => {
    readSource();
    readSize();
    readLength();
    readProgress();
    if (!isDescribed && (tracker.getResource() || tracker.getMediaTitle())) {
      isDescribed = true;
      readTitle();
      applyPlaylistResource(element, tracker);
      tracker.trackUpdate();
    }
  };
  const listen = (name: string, listener: () => void) =>
    element.addEventListener(name, listener, {
      capture: true,
      signal: media.signal,
    });

  applyPlaylistResource(element, tracker);
  readSize();
  readTitle();
  readLength();
  readProgress();

  listen("playing", () => {
    readSource();
    if (!isStopped(element) && !isPlaying) {
      readProgress();
      isPlaying = true;
      tracker.play();
    }
  });
  listen("durationchange", readLength);
  listen("loadedmetadata", refresh);
  listen("loadeddata", refresh);
  listen("pause", () => {
    const { currentTime, duration } = element;
    const isAtEnd = currentTime > 0 && currentTime === duration;
    if (!isAtEnd && !element.seeking) {
      readProgress();
      isPlaying = false;
      tracker.pause();
    }
  });
  listen("seeking", () => {
    if (element.seeking) {
      readProgress();
      const second = Math.trunc(tracker.getMediaProgressInSeconds());
      if (lastSeek !== second) {
        lastSeek = second;
        tracker.trackEvent("seek");
      }
    }
    tracker.seekStart();
  });
  listen("seeked", () => {
    readProgress();
    readLength();
    tracker.seekFinish();
  });
  listen("ended", () => {
    isPlaying = false;
    tracker.finish();
  });
  listen("timeupdate", () => {
    readProgress();
    readLength();
    if (!tracker.width) {
      readSize();
    }
    if (isStopped(element)) {
      return;
    }
    if (isBackground) {
      const watched = Math.round(tracker.watchedTime / 1000);
      const length = tracker.getMediaTotalLengthInSeconds();
      // A short muted loop is decoration.
      if (
        watched >= 30 &&
        length >= 1 &&
        length < 30 &&
        watched / length >= 3
      ) {
        tracker.disable();
      }
    }
    isDescribed = true;
    if (isPlaying) {
      tracker.update();
    } else {
      isPlaying = true;
      tracker.play();
    }
  });
  if (isVideo) {
    listen("resize", refresh);
    window.addEventListener("resize", readSize, { signal: media.signal });
  }
  tracker.wait(firstUpdate, refresh);
};

/** Opencast shows one lecture with several videos. Only one of them counts. */
const isExtraVideo = (root: Document | Element, video: HTMLVideoElement) => {
  const engage =
    document.querySelector("#engage_video") &&
    document.querySelector("#videoDisplay1_wrapper") &&
    root.querySelector("#videoDisplay1_wrapper");
  if (engage && !engage.contains(video)) {
    return true;
  }
  return (
    video.id !== "video_0" &&
    root.querySelector("#videoPlayerWrapper_0") !== null &&
    root.querySelector("#video_0") !== null
  );
};

/** Measure video and audio elements and the libraries that build on them. */
export const htmlPlayer = (media: MediaAnalytics): MediaPlayer => ({
  scanForMedia(root) {
    for (const video of root.querySelectorAll("video")) {
      if (!isMediaIgnored(video) && !isExtraVideo(root, video)) {
        watch(media, video, "Video");
      }
    }
    const sounds = Object.values(host().soundManager?.sounds ?? {}).flatMap(
      ({ _a: element, isHTML5 }) => (isHTML5 && element ? [element] : [])
    );
    for (const audio of [...root.querySelectorAll("audio"), ...sounds]) {
      if (!isMediaIgnored(audio)) {
        watch(media, audio, "Audio");
      }
    }
  },
});
