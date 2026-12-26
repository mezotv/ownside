import { quietly } from "@ownside/core/async";

import { fieldsOf } from "./values.js";
import type { Fields } from "./values.js";
import { readJson, report } from "./video-details.js";
import type { VideoDetails, VideoTracker } from "./video-details.js";

export interface VimeoEvent extends Fields {
  seconds?: number;
}
export interface VimeoPlayer {
  getVideoId: () => Promise<number | string>;
  getVolume: () => Promise<number>;
  on: (name: string, listener: (event: VimeoEvent) => void) => void;
}

type VimeoReporter = new (
  player: VimeoPlayer,
  authToken: string
) => { initialize: () => void; readonly metadata: VideoDetails };

export const vimeo = (track: VideoTracker): VimeoReporter =>
  /** Report playback of one Vimeo player. */
  class VimeoAnalytics {
    readonly metadata: VideoDetails = {
      content: {},
      playback: { videoPlayer: "Vimeo" },
    };
    readonly player: VimeoPlayer;
    readonly #authToken: string;
    #heartbeat = 0;
    #paused = false;

    constructor(player: VimeoPlayer, authToken: string) {
      this.player = player;
      this.#authToken = authToken;
    }

    readonly initialize = () => {
      this.#on("loaded", ({ id }) => this.#describe(String(id)));
      this.#on("play", () => {
        if (this.#paused) {
          this.#playback("Resumed");
          this.#paused = false;
        } else {
          this.#playback("Started");
          this.#content("Started");
        }
      });
      this.#on("pause", () => {
        this.#paused = true;
        this.#playback("Paused");
      });
      this.#on("ended", () => {
        this.#playback("Completed");
        this.#content("Completed");
      });
      this.#on("timeupdate", () => {
        const position = Number(this.metadata.playback.position);
        if (position - this.#heartbeat >= 10) {
          this.#content("Playing");
          this.#heartbeat = Math.floor(position);
        }
      });
      const start = async () => {
        await this.#describe(String(await this.player.getVideoId()));
      };
      quietly(start(), report);
    };

    #on(name: string, listener: (event: VimeoEvent) => void) {
      this.player.on(name, (event) => {
        quietly(this.#measure(event), report);
        listener(event);
      });
    }

    async #measure({ seconds }: VimeoEvent) {
      const volume = await this.player.getVolume();
      if (volume) {
        this.metadata.playback.sound = volume * 100;
      }
      this.metadata.playback.position = seconds;
    }

    async #describe(id: string) {
      try {
        const video = await readJson(`https://api.vimeo.com/videos/${id}`, {
          headers: { Authorization: `Bearer ${this.#authToken}` },
        });
        Object.assign(this.metadata.content, {
          description: video.description,
          publisher: fieldsOf(video.user).name,
          title: video.name,
        });
        Object.assign(this.metadata.playback, {
          position: 0,
          totalLength: video.duration,
        });
      } catch (error) {
        console.error("Request to Vimeo API Failed with:", error);
      }
    }

    #content(state: string) {
      track(`Video Content ${state}`, this.metadata.content, "VimeoAnalytics");
    }
    #playback(state: string) {
      track(
        `Video Playback ${state}`,
        this.metadata.playback,
        "VimeoAnalytics"
      );
    }
  };
