import { every, later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { getFirstParentWithClass, hasNamedTitle } from "./elements.js";
import { framesOf, listenToFrame, trackFrame } from "./frames.js";
import type { MediaAnalytics, MediaPlayer } from "./media-analytics.js";
import { host } from "./player-apis.js";

const origins = /^https:\/\/www\.youtube(?:-nocookie)?\.com$/u;
const states = { buffering: 3, ended: 0, paused: 2, playing: 1, unstarted: -1 };
const second = 1000;
const stalledAfter = 60;

const isYouTube = (source: string) =>
  source.includes("youtube.com") || source.includes("youtube-nocookie.com");

/** Let the player answer messages. This reloads players that did not allow it. */
const enableApi = (frame: HTMLIFrameElement) => {
  frame.setAttribute("enablejsapi", "true");
  const url = new URL(frame.src, window.location.href);
  if (url.searchParams.get("enablejsapi") !== "1") {
    url.searchParams.set("enablejsapi", "1");
    url.searchParams.set("origin", window.location.origin);
    frame.src = url.href;
  }
};

/** Talk to a player without the library that YouTube offers for it. */
const connect = (
  signal: AbortSignal,
  frame: HTMLIFrameElement,
  receive: (event: string, info: Value) => void
) => {
  const send = (message: Fields) =>
    frame.contentWindow?.postMessage(
      JSON.stringify({ ...message, channel: "widget", id: frame.id }),
      "*"
    );
  const greet = () => {
    send({ event: "listening" });
    for (const name of ["onReady", "onStateChange", "onError"]) {
      send({ args: [name], event: "command", func: "addEventListener" });
    }
  };
  listenToFrame(signal, frame, ({ data, origin }) => {
    const message =
      origins.test(origin) && isText(data) ? parseFields(data) : undefined;
    if (message) {
      receive(textOf(message.event) ?? "", message.info);
    }
  });
  frame.addEventListener("load", greet, { signal });
  greet();
};

const watch = (media: MediaAnalytics, frame: HTMLIFrameElement) => {
  if (
    (host().Plyr && getFirstParentWithClass(frame, "plyr", 2)) ||
    !media.claim(frame, "playerInstance")
  ) {
    return;
  }
  const { signal } = media;
  const tracker = trackFrame(media, "youtube", frame);
  let player: Fields = {};
  let mayName = !hasNamedTitle(frame);
  let video: string | undefined;
  let hasPlayed = false;
  let isBuffering = false;
  let isPaused = false;
  let isReady = false;
  let stopPolling: (() => void) | undefined;

  const readProgress = () => {
    const at = numberOf(player.currentTime) ?? 0;
    tracker.setMediaProgressInSeconds(at);
    return at;
  };
  const readTime = () => {
    readProgress();
    tracker.setMediaTotalLengthInSeconds(numberOf(player.duration) ?? 0);
  };
  const stop = () => {
    stopPolling?.();
    stopPolling = undefined;
  };
  const poll = () => {
    let last: number | undefined;
    let repeats = 0;
    stopPolling ??= every(signal, second, () => {
      if (!tracker.isPlaying) {
        return;
      }
      const at = readProgress();
      repeats = at === last ? repeats + 1 : 0;
      last = at;
      if (repeats >= stalledAfter) {
        repeats = 0;
        isPaused = true;
        tracker.pause();
      } else {
        tracker.update();
      }
    });
  };
  const readVideo = () => {
    const data = fieldsOf(player.videoData);
    const id = textOf(data.video_id);
    if (id && video && id !== video) {
      tracker.reset();
      tracker.setResource(textOf(player.videoUrl));
      mayName = true;
      hasPlayed = false;
      isBuffering = false;
    }
    video = id || video;
    return textOf(data.title);
  };
  const play = () => {
    const title = readVideo();
    readTime();
    if (mayName && title) {
      tracker.setMediaTitle(title);
    }
    mayName = false;
    if (!hasPlayed || isPaused) {
      hasPlayed = true;
      isPaused = false;
      isBuffering = false;
      tracker.play();
    } else if (isBuffering) {
      isBuffering = false;
      tracker.seekFinish();
    }
    tracker.update();
    poll();
  };
  const checkPause = () => {
    // Players also pause for a moment while they skip.
    if (player.playerState === states.paused) {
      readProgress();
      tracker.pause();
      isPaused = true;
      stop();
    }
  };
  const change = (state: Value) => {
    if (state === states.ended) {
      readTime();
      tracker.finish();
      stop();
    } else if (state === states.playing) {
      play();
    } else if (state === states.paused || state === states.unstarted) {
      later(signal, second, checkPause);
    } else if (state === states.buffering) {
      tracker.seekStart();
      isBuffering = true;
      stop();
    }
  };
  const ready = () => {
    // The player greets again after every load of its frame.
    if (isReady) {
      return;
    }
    isReady = true;
    const title = textOf(fieldsOf(player.videoData).title);
    if (mayName && title) {
      tracker.setMediaTitle(title);
    } else if (mayName) {
      media.applyFallbackTitle(frame, tracker);
    }
    tracker.trackUpdate();
    if (player.playerState === states.playing) {
      play();
    }
  };
  enableApi(frame);
  connect(signal, frame, (event, info) => {
    if (event === "onReady") {
      ready();
    } else if (event === "onStateChange") {
      player.playerState = info;
      change(info);
    } else if (event === "onError") {
      if (tracker.isPlaying) {
        isPaused = true;
        tracker.pause();
      }
    } else {
      player = { ...player, ...fieldsOf(info) };
    }
  });
};

/** Measure embedded YouTube videos. */
export const youTubePlayer = (media: MediaAnalytics): MediaPlayer => ({
  scanForMedia(root) {
    for (const frame of framesOf(root, isYouTube)) {
      watch(media, frame);
    }
  },
});
