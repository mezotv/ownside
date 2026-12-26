import { fieldsOf, isText } from "./values.js";
import { readJson, report } from "./video-details.js";
import type { VideoDetails, VideoTracker } from "./video-details.js";

export interface YouTubeEvent {
  data?: number;
}
export interface YouTubePlayer {
  addEventListener: (name: string, handler: string) => void;
  getCurrentTime: () => number;
  getPlaybackQuality: () => string;
  getPlaylist: () => string[] | null | undefined;
  getPlaylistIndex: () => number;
  getVideoData: () => { video_id: string };
  getVolume: () => number;
  isMuted: () => boolean;
}
interface YouTubePage extends Window {
  segmentYoutubeOnReady?: () => void;
  segmentYoutubeOnStateChange?: (event: YouTubeEvent) => void;
}

/** Player states of the YouTube IFrame API. */
const state = { buffering: 3, ended: 0, paused: 2, playing: 1, unstarted: -1 };

const secondsIn = (duration: string) => {
  const { hours, minutes, seconds } =
    /PT(?:(?<hours>\d+)H)?(?:(?<minutes>\d+)M)?(?:(?<seconds>\d+)S)?/u.exec(
      duration
    )?.groups ?? {};
  return (
    Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0)
  );
};

const emptyDetails = (): VideoDetails => ({
  content: {},
  playback: { video_player: "youtube" },
});

const describeVideos = async (ids: readonly string[], key: string) => {
  const address = `https://www.googleapis.com/youtube/v3/videos?id=${ids.join(",")}&part=snippet,contentDetails&key=${key}`;
  const { items } = await readJson(address);
  const videos = (Array.isArray(items) ? items : []).map(fieldsOf);
  if (videos.length < ids.length) {
    throw new Error("The video service left out a video");
  }
  const total = videos
    .map(({ contentDetails }) => fieldsOf(contentDetails).duration)
    .filter(isText)
    .reduce((sum, duration) => sum + secondsIn(duration), 0);
  return videos.slice(0, ids.length).map<VideoDetails>(({ snippet }) => {
    const details = fieldsOf(snippet);
    return {
      content: {
        airdate: details.publishedAt,
        channel: details.channelTitle,
        description: details.description,
        keywords: details.tags,
        title: details.title,
      },
      playback: { total_length: total, video_player: "youtube" },
    };
  });
};

type YouTubeReporter = new (
  player: YouTubePlayer,
  apiKey: string
) => {
  initialize: () => void;
  metadata: VideoDetails[];
  onPlayerStateChange: (event: YouTubeEvent) => void;
};

export const youTube = (track: VideoTracker): YouTubeReporter =>
  /** Report playback of one YouTube player, also when it plays a list. */
  class YouTubeAnalytics {
    metadata: VideoDetails[] = [emptyDetails()];
    readonly player: YouTubePlayer;
    readonly #apiKey: string;
    #buffering = false;
    #contentStarted = false;
    #index = 0;
    #last = { elapsed: 0, reported: Date.now() };
    #loaded = false;
    #paused = false;
    #seeking = false;
    #started = false;

    constructor(player: YouTubePlayer, apiKey: string) {
      this.player = player;
      this.#apiKey = apiKey;
    }

    readonly initialize = () => {
      // The player calls page functions by name.
      const page: YouTubePage = window;
      page.segmentYoutubeOnReady = () => {
        this.#describe();
      };
      page.segmentYoutubeOnStateChange = this.onPlayerStateChange;
      this.player.addEventListener("onReady", "segmentYoutubeOnReady");
      this.player.addEventListener(
        "onStateChange",
        "segmentYoutubeOnStateChange"
      );
    };

    readonly onPlayerStateChange = ({ data }: YouTubeEvent) => {
      const position = this.player.getCurrentTime();
      const details = this.metadata[this.#index];
      if (details) {
        details.content.position = position;
        Object.assign(details.playback, {
          position,
          quality: this.player.getPlaybackQuality(),
          sound: this.player.isMuted() ? 0 : this.player.getVolume(),
        });
      }
      if (data === state.unstarted && !this.#loaded) {
        this.#describe();
        this.#loaded = true;
      } else if (data === state.buffering) {
        this.#buffer();
      } else if (data === state.playing) {
        this.#play();
      } else if (data === state.paused) {
        this.#pause();
      } else if (data === state.ended) {
        this.#end();
      }
      this.#last = {
        elapsed: this.player.getCurrentTime() * 1000,
        reported: Date.now(),
      };
    };

    async #describe() {
      const ids = this.player.getPlaylist() ?? [
        this.player.getVideoData().video_id,
      ];
      try {
        this.metadata = await describeVideos(ids, this.#apiKey);
      } catch (error) {
        this.metadata = ids.map(emptyDetails);
        report(error instanceof Error ? error : new Error(String(error)));
      }
    }

    #buffer() {
      const jumped = this.#jumped();
      if (!this.#started) {
        this.#started = true;
        this.#playback("Started");
      }
      if (jumped && !this.#seeking) {
        this.#seeking = true;
        this.#playback("Seek Started");
      }
      if (this.#seeking) {
        this.#playback("Seek Completed");
        this.#seeking = false;
      }
      const list = this.player.getPlaylist();
      const next = this.player.getPlaylistIndex();
      if (list && this.player.getCurrentTime() === 0 && next !== this.#index) {
        this.#contentStarted = false;
        if (this.#index === list.length - 1 && next === 0) {
          this.#playback("Completed", next);
          this.#playback("Started", next);
        }
      }
      this.#playback("Buffer Started");
      this.#buffering = true;
    }

    #play() {
      if (!this.#contentStarted) {
        this.#index = Math.max(this.player.getPlaylistIndex(), 0);
        this.#content("Started");
        this.#contentStarted = true;
      }
      this.#endBuffer();
      if (this.#paused) {
        this.#playback("Resumed");
        this.#paused = false;
      }
    }

    #pause() {
      const jumped = this.#jumped();
      this.#endBuffer();
      if (this.#paused) {
        return;
      }
      if (jumped) {
        this.#playback("Seek Started");
        this.#seeking = true;
      } else {
        this.#playback("Paused");
        this.#paused = true;
      }
    }

    #end() {
      this.#content("Completed");
      this.#contentStarted = false;
      const index = this.player.getPlaylistIndex();
      const list = this.player.getPlaylist();
      if (index === -1 || (list && index === list.length - 1)) {
        this.#playback("Completed");
        this.#started = false;
      }
    }

    #endBuffer() {
      if (this.#buffering) {
        this.#playback("Buffer Completed");
        this.#buffering = false;
      }
    }

    /** Compare the clock with the video. More than two seconds apart is a seek. */
    #jumped() {
      const waited =
        this.#paused || this.#buffering ? 0 : Date.now() - this.#last.reported;
      const played = this.player.getCurrentTime() * 1000 - this.#last.elapsed;
      return Math.abs(waited - played) > 2000;
    }

    #content(name: string) {
      const { content } = this.metadata[this.#index] ?? emptyDetails();
      track(`Video Content ${name}`, content, "YoutubeAnalytics");
    }
    #playback(name: string, index = this.#index) {
      const { playback } = this.metadata[index] ?? emptyDetails();
      track(`Video Playback ${name}`, playback, "YoutubeAnalytics");
    }
  };
