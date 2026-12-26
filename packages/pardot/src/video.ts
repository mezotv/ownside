import { later } from "@ownside/core/client";

import type { Reporter } from "./chat.js";
import { buildAddress, report } from "./page.js";

type Listener = (type?: string, email?: string) => void;
interface Video {
  bind: (event: string, listener: Listener) => void;
  getEventKey: () => string;
  getVisitorKey: () => string | undefined;
  hashedId: () => string;
  name: () => string;
  params?: { autoPlay?: boolean };
  ready: (listener: () => void) => void;
  state: () => string;
  unbind?: (event: string, listener: Listener) => void;
}
interface Host extends Window {
  wistiaEmbeds?: { onFind: (listener: (video: Video) => void) => void };
  wistiaPlaylist?: {
    bind: (event: string, listener: () => void) => void;
    currentVideo: () => Video;
    ready: (listener: () => void) => void;
  };
}

const keyDelay = 500;

/** Report plays and conversions of the Wistia videos on the page. */
export const watchWistia = (
  { account, campaign, isRefused }: Reporter,
  hostname: string,
  visitor: () => string | undefined,
  signal: AbortSignal
) => {
  const host: Host = window;
  const send = (video: Video, type: string, email?: string) => {
    if (signal.aborted || isRefused()) {
      return;
    }
    const address = buildAddress(`https://${hostname}/video/analytics`, {
      account_id: account,
      campaign_id: campaign,
      email,
      hashed_id: video.hashedId(),
      provider: "wistia",
      type,
      video_name: video.name(),
      visitor_id: visitor() ?? "",
      wistia_event_key: video.getEventKey(),
      wistia_visitor_key: video.getVisitorKey(),
    });
    report(address, signal);
  };
  const listen = (video: Video, event: string, listener: Listener) => {
    video.bind(event, listener);
    signal.addEventListener("abort", () => video.unbind?.(event, listener), {
      once: true,
    });
  };
  const watch = (video: Video) => {
    if (video.state() === "playing" || video.params?.autoPlay) {
      send(video, "play");
    } else {
      const play = () => {
        send(video, "play");
        video.unbind?.("play", play);
      };
      listen(video, "play", play);
    }
    listen(video, "conversion", (_type, email) =>
      send(video, "conversion", email)
    );
  };
  // Wistia creates its visitor key a moment after the video is ready.
  const find = (video: Video) => {
    if (signal.aborted) {
      return;
    }
    if (video.getVisitorKey()) {
      watch(video);
    } else {
      later(signal, keyDelay, () => find(video));
    }
  };
  const playlist = host.wistiaPlaylist;
  if (playlist) {
    const current = () => find(playlist.currentVideo());
    playlist.ready(current);
    playlist.bind("afterembed", current);
  } else {
    host.wistiaEmbeds?.onFind((video) => video.ready(() => find(video)));
  }
};
