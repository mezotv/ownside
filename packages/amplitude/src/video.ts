import { randomId } from "@ownside/core/crypto";
import type { Fields } from "@ownside/core/values";

import type { ClientApi } from "./api.js";

/** A player in a frame, with the methods of the player.js protocol. */
export interface EmbeddedPlayer {
  elem?: Element;
  getCurrentTime: (done: (seconds: number) => void) => void;
  getDuration: (done: (seconds: number) => void) => void;
  off: (event: string, listener: () => void) => void;
  on: (event: string, listener: () => void) => void;
}
export interface VideoOptions {
  extraEventProperties?: Fields;
  /** `mux` also reads the title and the IDs of the video. */
  vendor?: string;
}
interface Position {
  duration: number;
  seconds: number;
}
type StopReason = "ended" | "paused";
interface Listeners {
  pause: () => void;
  ended: () => void;
  ready?: () => void;
  play: () => void;
  seeked: () => void;
  seeking: () => void;
  timeupdate: () => void;
}

const percent = ({ duration, seconds }: Position) =>
  Number.isFinite(seconds) && Number.isFinite(duration) && duration > 0
    ? Math.min(100, Math.max(0, (seconds / duration) * 100))
    : 0;
const readMux = (element: Element | undefined): Fields => {
  if (element instanceof HTMLVideoElement) {
    return {
      mux_playback_id: element.getAttribute("playback-id"),
      mux_video_id: element.getAttribute("metadata-video-id"),
      mux_video_title: element.getAttribute("metadata-video-title"),
    };
  }
  try {
    const { pathname, searchParams } = new URL(
      element?.getAttribute("src") ?? ""
    );
    return {
      mux_playback_id: pathname.split("/").pop(),
      mux_video_id: searchParams.get("metadata-video-id"),
      mux_video_title: searchParams.get("metadata-video-title"),
    };
  } catch {
    return {};
  }
};

/** Counts playback and reports when it starts and stops. */
class Playback {
  isSeeking = false;
  readonly #client: ClientApi;
  readonly #element: Element | undefined;
  readonly #options: VideoOptions;
  readonly #viewId = randomId();
  #isPlaying = false;
  #position = 0;
  #watched: number | undefined;

  constructor(
    client: ClientApi,
    element: Element | undefined,
    options: VideoOptions
  ) {
    this.#client = client;
    this.#element = element;
    this.#options = options;
  }

  #describe(position: Position, reason?: StopReason): Fields {
    const { extraEventProperties, vendor } = this.#options;
    return {
      duration: position.duration,
      last_position: position.seconds,
      percent_completed: percent(position),
      start_time: position.seconds,
      ...(reason && { stop_reason: reason, watch_duration: this.#watched }),
      ...(vendor === "mux" && readMux(this.#element)),
      view_session_id: this.#viewId,
      ...extraEventProperties,
    };
  }
  start(position: Position) {
    this.#position = position.seconds;
    if (!this.#isPlaying) {
      this.#isPlaying = true;
      this.#client.track("Video Content Started", this.#describe(position));
    }
  }
  stop(position: Position, reason: StopReason) {
    this.#position = position.seconds;
    if (this.#isPlaying) {
      this.#isPlaying = false;
      this.#client.track(
        "Video Content Stopped",
        this.#describe(position, reason)
      );
    }
  }
  move(seconds: number, isSeeking: boolean) {
    if (this.#isPlaying) {
      if (!isSeeking) {
        this.#watched = (this.#watched ?? 0) + seconds - this.#position;
      }
      this.#position = seconds;
    }
  }
  seek(seconds: number) {
    this.isSeeking = false;
    this.#position = seconds;
  }
}

const listenersOf = (
  playback: Playback,
  read: () => Promise<Position>
): Listeners => ({
  ended: async () => playback.stop(await read(), "ended"),
  pause: async () => playback.stop(await read(), "paused"),
  play: async () => playback.start(await read()),
  async seeked() {
    const { seconds } = await read();
    playback.seek(seconds);
  },
  seeking() {
    playback.isSeeking = true;
  },
  async timeupdate() {
    const { seconds } = await read();
    playback.move(seconds, playback.isSeeking);
  },
});

const askPlayer = async (player: EmbeddedPlayer): Promise<Position> => {
  const duration = Promise.withResolvers<number>();
  const seconds = Promise.withResolvers<number>();
  player.getDuration(duration.resolve);
  player.getCurrentTime(seconds.resolve);
  return { duration: await duration.promise, seconds: await seconds.promise };
};

/** Report when a video starts and stops. Returns a function that ends the observation. */
export const trackVideo = (
  client: ClientApi,
  video: EmbeddedPlayer | HTMLVideoElement,
  options: VideoOptions = {}
) => {
  if (video instanceof HTMLVideoElement) {
    const controller = new AbortController();
    const playback = new Playback(client, video, options);
    const read = () => ({
      duration: video.duration,
      seconds: video.currentTime,
    });
    const listen = (event: string, listener: () => void) =>
      video.addEventListener(event, listener, { signal: controller.signal });
    listen("play", () => playback.start(read()));
    listen("pause", () => playback.stop(read(), "paused"));
    listen("ended", () => playback.stop(read(), "ended"));
    listen("seeking", () => {
      playback.isSeeking = true;
    });
    listen("seeked", () => playback.seek(video.currentTime));
    listen("timeupdate", () =>
      playback.move(video.currentTime, video.seeking || playback.isSeeking)
    );
    return () => controller.abort();
  }
  const playback = new Playback(client, video.elem, options);
  const listeners = Object.entries(
    listenersOf(playback, () => askPlayer(video))
  );
  const start = () => {
    for (const [event, listener] of listeners) {
      video.on(event, listener);
    }
  };
  video.on("ready", start);
  return () => {
    video.off("ready", start);
    for (const [event, listener] of listeners) {
      video.off(event, listener);
    }
  };
};
