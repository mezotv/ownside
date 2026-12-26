import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { getMediaTitle, hasNamedTitle, namedResource } from "./elements.js";
import { framesOf, listenToFrame } from "./frames.js";
import type { MediaAnalytics, MediaPlayer } from "./media-analytics.js";

const origins = /^https?:\/\/w\.soundcloud\.com$/u;
const events = ["play", "playProgress", "pause", "finish", "seek"];
const quietAfterPause = 1000;

const seconds = (milliseconds: Value) =>
  Math.floor((numberOf(milliseconds) ?? 0) / 1000);

/** Receive messages without the library that SoundCloud offers for its widget. */
const receive = (
  signal: AbortSignal,
  frame: HTMLIFrameElement,
  listener: (name: string, value: Value) => void
) =>
  listenToFrame(signal, frame, ({ data, origin }) => {
    const message =
      origins.test(origin) && isText(data) ? parseFields(data) : undefined;
    if (message) {
      listener(textOf(message.method) ?? "", message.value);
    }
  });

const watch = (media: MediaAnalytics, frame: HTMLIFrameElement) => {
  if (!media.claim(frame, "playerInstance")) {
    return;
  }
  const { signal } = media;
  const tracker = media.createTracker(
    "soundcloud",
    "Audio",
    namedResource(frame)
  );
  const title = getMediaTitle(frame);
  if (title) {
    tracker.setMediaTitle(title);
  }
  let mayName = !hasNamedTitle(frame);
  let current: Value;
  let index = -1;
  let hasPlayed = false;
  let isSeeking = false;
  let isQuiet = false;
  let isReady = false;

  const send = (method: string, value: string | null = null) =>
    frame.contentWindow?.postMessage(JSON.stringify({ method, value }), "*");
  const describe = (sound: Fields) => {
    current = sound.id;
    const name = textOf(sound.title);
    if (mayName && !tracker.getMediaTitle() && name) {
      tracker.setMediaTitle(name);
    }
    const address = textOf(sound.uri);
    if (address && !tracker.getResource()) {
      tracker.setResource(address);
    }
    if (sound.duration) {
      tracker.setMediaTotalLengthInSeconds(seconds(sound.duration));
    }
    tracker.trackUpdate();
  };
  /** Another track of a playlist starts. */
  const changeSound = (id: Value) => {
    current = id;
    tracker.reset();
    tracker.setResource("");
    tracker.setMediaTitle("");
    mayName = true;
    isSeeking = false;
    send("getCurrentSound");
  };
  const readTime = (value: Fields) => {
    send("getDuration");
    if (value.currentPosition !== undefined) {
      tracker.setMediaProgressInSeconds(seconds(value.currentPosition));
    }
  };
  const progress = () => {
    if (isQuiet) {
      return;
    }
    if (tracker.isPaused) {
      tracker.play();
    } else if (tracker.isPlaying) {
      if (isSeeking) {
        isSeeking = false;
        tracker.seekFinish();
      }
      tracker.update();
    }
  };
  const pause = () => {
    const at = tracker.getMediaProgressInSeconds();
    if (at && at === tracker.getMediaTotalLengthInSeconds()) {
      return;
    }
    tracker.pause();
    // Late progress messages must not resume the player.
    isQuiet = true;
    later(signal, quietAfterPause, () => {
      isQuiet = false;
    });
  };
  const follow = (name: string, value: Fields) => {
    if (!tracker.getMediaTitle() || !tracker.getResource()) {
      return;
    }
    if (value.soundId && value.soundId !== current) {
      changeSound(value.soundId);
      return;
    }
    readTime(value);
    if (name === "play") {
      tracker.play();
    } else if (name === "playProgress") {
      progress();
    } else if (name === "pause") {
      pause();
    } else if (name === "finish") {
      tracker.finish();
    } else {
      tracker.seekStart();
      isSeeking = true;
    }
  };
  receive(signal, frame, (name, value) => {
    if (name === "ready") {
      if (!isReady) {
        isReady = true;
        for (const event of events) {
          send("addEventListener", event);
        }
        send("getCurrentSound");
      }
    } else if (name === "getCurrentSound") {
      if (value) {
        describe(fieldsOf(value));
      } else {
        send("getCurrentSoundIndex");
      }
    } else if (name === "getCurrentSoundIndex") {
      index = numberOf(value) ?? -1;
      if (index >= 0) {
        send("getSounds");
      }
    } else if (name === "getSounds") {
      const sound = listOf(value)[index];
      if (sound) {
        describe(fieldsOf(sound));
      }
    } else if (name === "getDuration") {
      tracker.setMediaTotalLengthInSeconds(seconds(value));
    } else if (events.includes(name)) {
      if (name === "playProgress" && !hasPlayed) {
        follow("play", fieldsOf(value));
      }
      hasPlayed ||= name === "play" || name === "playProgress";
      follow(name, fieldsOf(value));
    }
  });
};

/** Measure embedded SoundCloud widgets. */
export const soundCloudPlayer = (media: MediaAnalytics): MediaPlayer => ({
  scanForMedia(root) {
    for (const frame of framesOf(root, (source) =>
      source.includes("w.soundcloud.com")
    )) {
      watch(media, frame);
    }
  },
});
