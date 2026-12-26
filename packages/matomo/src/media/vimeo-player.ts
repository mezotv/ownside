import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { hasNamedTitle } from "./elements.js";
import { framesOf, listenToFrame, trackFrame } from "./frames.js";
import type { MediaAnalytics, MediaPlayer } from "./media-analytics.js";

const origins = /^https?:\/\/(?:player\.)?vimeo\.com$/u;
const events = ["play", "pause", "finish", "seek", "seeked", "playProgress"];
/** Vimeo also reports a pause for a moment while it skips. */
const pauseCheck = 700;

const watch = (media: MediaAnalytics, frame: HTMLIFrameElement) => {
  if (!media.claim(frame, "playerInstance")) {
    return;
  }
  const tracker = trackFrame(media, "vimeo", frame);
  const mayName = !hasNamedTitle(frame);
  let origin = "*";
  let isReady = false;
  let isSeeking = false;
  let lastSeek: number | undefined;

  const send = (method: string, value?: string) =>
    frame.contentWindow?.postMessage(
      value === undefined ? { method } : { method, value },
      origin
    );
  const start = () => {
    if (isReady) {
      return;
    }
    isReady = true;
    for (const name of events) {
      send("addEventListener", name);
    }
    send("getVideoTitle");
  };
  const answer = ({ method, value }: Fields) => {
    if (method === "getVideoTitle") {
      const title = textOf(value);
      if (mayName && title) {
        tracker.setMediaTitle(title);
      } else if (mayName) {
        media.applyFallbackTitle(frame, tracker);
      }
      tracker.trackUpdate();
    } else if (method === "getPaused" && value) {
      tracker.pause();
    }
  };
  const follow = (name: string, data: Fields) => {
    const at = numberOf(data.seconds);
    const length = numberOf(data.duration);
    const isProgress = name === "playProgress" || name === "timeupdate";
    if (at) {
      if (isProgress && tracker.getMediaProgressInSeconds() === at) {
        return;
      }
      tracker.setMediaProgressInSeconds(at);
    }
    if (length) {
      tracker.setMediaTotalLengthInSeconds(length);
    }
    if (isProgress) {
      if (isSeeking) {
        isSeeking = false;
        tracker.seekFinish();
      }
      tracker.update();
    } else if (name === "play") {
      tracker.play();
    } else if (name === "seek") {
      tracker.seekStart();
      isSeeking = true;
    } else if (name === "seeked") {
      const second = Math.trunc(tracker.getMediaProgressInSeconds());
      if (lastSeek !== second) {
        lastSeek = second;
        tracker.trackEvent("seek");
      }
    } else if (name === "pause" && !(at && at === length)) {
      later(media.signal, pauseCheck, () => send("getPaused"));
    } else if (name === "finish") {
      tracker.finish();
    }
  };
  listenToFrame(media.signal, frame, (event) => {
    if (!origins.test(event.origin)) {
      return;
    }
    const message = isText(event.data)
      ? parseFields(event.data)
      : fieldsOf(event.data);
    if (!message) {
      return;
    }
    if (message.event === "ready" || message.method === "ping") {
      ({ origin } = event);
      start();
    } else if (message.method === undefined) {
      const data = message.data ? fieldsOf(message.data) : message;
      follow(textOf(message.event) ?? "", data);
    } else {
      answer(message);
    }
  });
  send("ping");
};

const isVimeo = (source: string) =>
  source.includes("player.vimeo.com") ||
  (source.includes("vimeo.com") && source.includes("embed"));

/** Measure embedded Vimeo videos. */
export const vimeoPlayer = (media: MediaAnalytics): MediaPlayer => ({
  scanForMedia(root) {
    for (const frame of framesOf(root, isVimeo)) {
      watch(media, frame);
    }
  },
});
