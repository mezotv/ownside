import { later } from "./client.js";
import {
  fieldsOf,
  isNumber,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "./values.js";
import type { Fields } from "./values.js";

export type VideoStatus =
  | "buffering"
  | "complete"
  | "pause"
  | "progress"
  | "seek"
  | "start";

export interface VideoReport {
  /** Seconds. */
  currentTime: number;
  duration: number;
  /** Seconds that the video has played, without skipped parts. */
  elapsed: number;
  frame: HTMLIFrameElement;
  percent: number;
  status: VideoStatus;
  title: string;
  url: string;
  /** At least half of the player is on the screen. */
  visible: boolean;
}
export interface VideoOptions {
  /** Add `enablejsapi=1` to players without it. This reloads them. */
  enableApi?: boolean;
  /** Report progress at these percentages. */
  percentages?: readonly number[];
  /** Report progress at these times, in seconds. */
  seconds?: readonly number[];
}

const hosts = new Set(["www.youtube.com", "www.youtube-nocookie.com"]);
const states = { buffering: 3, ended: 0, paused: 2, playing: 1, unstarted: -1 };

const playerUrl = (frame: HTMLIFrameElement) => {
  const url = URL.canParse(frame.src) ? new URL(frame.src) : undefined;
  return url && hosts.has(url.hostname) && url.pathname.startsWith("/embed/")
    ? url
    : undefined;
};

const isMostlyVisible = (element: Element) => {
  const { bottom, height, left, right, top, width } =
    element.getBoundingClientRect();
  const across = Math.min(right, window.innerWidth) - Math.max(left, 0);
  const down = Math.min(bottom, window.innerHeight) - Math.max(top, 0);
  const area = width * height;
  return (
    !document.hidden &&
    area > 0 &&
    (Math.max(across, 0) * Math.max(down, 0)) / area >= 0.5
  );
};

const idle = () => {
  // No milestone is ahead.
};
interface Milestone {
  /** The time in the video, in seconds. */
  at: number;
  percent?: number;
}

const follow = (
  signal: AbortSignal,
  frame: HTMLIFrameElement,
  { percentages = [], seconds = [] }: VideoOptions,
  listener: (report: VideoReport) => void
) => {
  const video = { duration: 0, rate: 1, time: 0, title: "", url: "" };
  let state = states.unstarted;
  let started = false;
  let elapsed = 0;
  let countedAt = 0;
  // Where the video last started to play, or changed its speed.
  let resumedAt = 0;
  let resumedTime = 0;
  let milestones: Milestone[] = [];

  const report = (status: VideoStatus, { at, percent }: Partial<Milestone>) => {
    const { duration, title, url } = video;
    const currentTime = Math.round(at ?? video.time);
    listener({
      currentTime,
      duration,
      elapsed: Math.round(elapsed),
      frame,
      percent:
        percent ??
        (duration > 0 ? Math.round((currentTime / duration) * 100) : 0),
      status,
      title,
      url,
      visible: isMostlyVisible(frame),
    });
  };
  const count = () => {
    elapsed += ((performance.now() - countedAt) * video.rate) / 1000;
    countedAt = performance.now();
  };
  let cancel = idle;
  const pass = () => {
    const milestone = milestones.shift();
    if (milestone) {
      count();
      report("progress", milestone);
    }
  };
  // Players report their time only now and then, so a timer follows the video.
  const awaitMilestone = () => {
    cancel();
    cancel = idle;
    // Skipped parts do not count as progress.
    milestones = milestones.filter(({ at }) => at >= video.time);
    const [next] = milestones;
    if (next && next.at <= video.duration && video.rate > 0) {
      const delay = ((next.at - video.time) / video.rate) * 1000;
      cancel = later(signal, delay, () => {
        video.time = next.at;
        pass();
        awaitMilestone();
      });
    }
  };
  const halt = () => {
    cancel();
    cancel = idle;
  };
  const play = () => {
    if (!started) {
      started = true;
      elapsed = 0;
      milestones = [
        ...seconds.map((at): Milestone => ({ at })),
        ...percentages.map((percent): Milestone => ({
          at: (percent / 100) * video.duration,
          percent,
        })),
      ].toSorted((left, right) => left.at - right.at);
      report("start", {});
    }
    resumedAt = performance.now();
    resumedTime = video.time;
    countedAt = resumedAt;
    awaitMilestone();
  };
  const stop = (next: number) => {
    const expected = ((performance.now() - resumedAt) * video.rate) / 1000;
    halt();
    const skipped = Math.abs(expected - (video.time - resumedTime)) > 1;
    count();
    if (skipped) {
      report("seek", {});
    } else {
      report(next === states.paused ? "pause" : "buffering", {});
    }
  };
  const finish = () => {
    const playing = cancel !== idle;
    halt();
    if (playing) {
      pass();
      // The end can skip milestones. Only those at the very end still count.
      milestones = milestones.filter(({ at }) => at >= video.time);
      const ahead = milestones.filter(({ at }) => at <= video.duration);
      for (const _milestone of ahead) {
        pass();
      }
    }
    if (started) {
      count();
      report("complete", { at: video.duration, percent: 100 });
    }
    started = false;
  };
  const change = (next: number) => {
    const playing = state === states.playing;
    state = next;
    if (next === states.playing && !playing) {
      play();
    } else if (next === states.ended) {
      finish();
    } else if (
      playing &&
      (next === states.paused || next === states.buffering)
    ) {
      stop(next);
    }
  };
  /** Take in what the player reports about itself. */
  return (event: string, info: Fields[string]) => {
    if (event === "onStateChange" && isNumber(info)) {
      if (info !== state) {
        change(info);
      }
      return;
    }
    const fields = fieldsOf(info);
    const data = fieldsOf(fields.videoData);
    video.duration = Math.round(numberOf(fields.duration) ?? video.duration);
    const rate = numberOf(fields.playbackRate) ?? video.rate;
    video.time = numberOf(fields.currentTime) ?? video.time;
    video.title = textOf(data.title) ?? video.title;
    video.url = textOf(fields.videoUrl) ?? video.url;
    if (rate !== video.rate) {
      count();
      video.rate = rate;
      if (state === states.playing) {
        resumedAt = performance.now();
        resumedTime = video.time;
        awaitMilestone();
      }
    }
    const next = numberOf(fields.playerState);
    if (next !== undefined && next !== state) {
      change(next);
    }
  };
};

/** Ask a player to report what it does. */
const greet = (frame: HTMLIFrameElement) => {
  const url = playerUrl(frame);
  if (!url || !frame.contentWindow) {
    return;
  }
  const send = (message: Fields) =>
    frame.contentWindow?.postMessage(
      JSON.stringify({ ...message, channel: "widget", id: frame.id }),
      url.origin
    );
  send({ event: "listening" });
  send({
    args: ["onStateChange"],
    event: "command",
    func: "addEventListener",
  });
};

/**
 * Follow YouTube players through the messages of their embed, without loading the
 * player library. Players need `enablejsapi=1` in their address.
 */
export const observeYouTube = (
  signal: AbortSignal,
  options: VideoOptions,
  listener: (report: VideoReport) => void
) => {
  if (signal.aborted) {
    return;
  }
  const players = new Map<HTMLIFrameElement, ReturnType<typeof follow>>();
  const inspect = (frame: HTMLIFrameElement) => {
    const url = playerUrl(frame);
    if (!url || players.has(frame)) {
      return;
    }
    if (url.searchParams.get("enablejsapi") !== "1") {
      if (!options.enableApi) {
        return;
      }
      url.searchParams.set("enablejsapi", "1");
      if (!url.searchParams.has("origin")) {
        url.searchParams.set("origin", location.origin);
      }
      frame.src = url.href;
    }
    players.set(frame, follow(signal, frame, options, listener));
    frame.addEventListener("load", () => greet(frame), { signal });
    greet(frame);
  };
  const scan = () => {
    for (const frame of document.querySelectorAll("iframe")) {
      inspect(frame);
    }
  };
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent) => {
      if (!URL.canParse(origin) || !hosts.has(new URL(origin).hostname)) {
        return;
      }
      for (const [frame, receive] of players) {
        if (frame.contentWindow === source) {
          const message = parseFields(isText(data) ? data : undefined);
          receive(textOf(message?.event) ?? "", message?.info);
        }
      }
    },
    { signal }
  );
  const observer = new MutationObserver(scan);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  scan();
};
