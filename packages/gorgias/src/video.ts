import { element } from "@ownside/widget/dom";

const figure =
  /<figure[^<]{0,1000}?><div[^<]{0,1000}?data-video-src="(?<url>[^"<]{1,4000})"[^<]{0,1000}?><\/div><\/figure>/u;
const emptyLine = "<div><br></div>";

/** Take the videos out of a message. Its markup names them, but holds no player. */
export const splitVideos = (html: string) => {
  const all = new RegExp(figure.source, "gu");
  const urls = [...html.matchAll(all)].map(({ groups }) => groups?.url ?? "");
  const place = html.search(figure);
  return place === -1
    ? { html, urls }
    : {
        html:
          html.slice(0, place) +
          html.slice(place).replaceAll(all, "").replace(emptyLine, ""),
        urls,
      };
};

const fileTypes = /\.(?:m4v|mov|mp4|og[gv]|webm)$/iu;
const youtubeHosts = /^(?:www\.|m\.)?youtube(?:-nocookie)?\.com$/u;
const youtubeId = /^[\w-]{11}$/u;
const vimeoHash = /^[\da-f]+$/iu;
const times = {
  end: /[?&#]end=(?<time>[\dhms]+)/u,
  start: /[?&#](?:start|t)=(?<time>[\dhms]+)/u,
};
const units = new Map([
  ["h", 60 * 60],
  ["m", 60],
  ["s", 1],
]);

/** Read a time such as 1h2m3s or 90 from an address, in seconds. */
const secondsIn = (source: string, pattern: RegExp) => {
  const time = pattern.exec(source)?.groups?.time;
  if (!time) {
    return;
  }
  if (/^\d+$/u.test(time)) {
    return Number(time);
  }
  const parts = [...time.matchAll(/(?<count>\d{1,9})(?<unit>[hms])/gu)];
  return parts.length > 0
    ? parts.reduce(
        (sum, { groups }) =>
          sum + Number(groups?.count) * (units.get(groups?.unit ?? "") ?? 0),
        0
      )
    : undefined;
};

const youtubePlayer = (id: string, source: string, isPrivate: boolean) => {
  const url = new URL(
    `/embed/${id}`,
    `https://www.youtube${isPrivate ? "-nocookie" : ""}.com`
  );
  const start = secondsIn(source, times.start);
  const end = secondsIn(source, times.end);
  url.search = new URLSearchParams({
    enablejsapi: "1",
    playsinline: "1",
    ...(start !== undefined && { start: String(start) }),
    ...(end !== undefined && { end: String(end) }),
    origin: window.location.origin,
  }).toString();
  return url.href;
};
const isNumber = (part = "") => /^\d+$/u.test(part);
/** A video that is not listed plays only with the hash from its address. */
const vimeoPlayer = (parts: readonly string[], given: string | null) => {
  const place = isNumber(parts[0]) ? 0 : parts.findLastIndex(isNumber);
  const number = parts[place];
  if (number === undefined) {
    return;
  }
  const hash = [given, parts[place + 1]].find(
    (part) => part && vimeoHash.test(part)
  );
  return `https://player.vimeo.com/video/${number}?api=1${hash ? `&h=${hash}` : ""}`;
};

/** The address of the page that plays a video of a known service. */
export const playerUrl = (source: string) => {
  if (!URL.canParse(source)) {
    return;
  }
  const { hostname, pathname, searchParams } = new URL(source);
  const parts = pathname.split("/").filter(Boolean);
  let id: string | undefined;
  if (hostname === "youtu.be") {
    [id] = parts;
  } else if (youtubeHosts.test(hostname)) {
    id = parts[0] === "watch" ? (searchParams.get("v") ?? "") : parts[1];
  }
  if (id !== undefined) {
    return youtubeId.test(id)
      ? youtubePlayer(id, source, hostname.includes("nocookie"))
      : undefined;
  }
  return /(?:^|\.)vimeo\.com$/u.test(hostname)
    ? vimeoPlayer(parts, searchParams.get("h"))
    : undefined;
};

/** Whether the visitor started the video, from what its player says. */
const isStart = (data: MessageEvent["data"]) => {
  const text = String(data);
  return (
    /"playerState":\s*1\b/u.test(text) ||
    /"event":\s*"(?:play|playProgress)"/u.test(text)
  );
};

/** Ask the players of YouTube and Vimeo to report what they do. */
const listening = [
  '{"event":"listening","id":1}',
  '{"method":"addEventListener","value":"play"}',
];

/** Draw a player. The video service loads only while a message shows its video. */
export const drawVideo = (
  url: string,
  onStart: () => void,
  signal: AbortSignal
) => {
  const place = element("div", { class: "video" });
  let started = false;
  const start = () => {
    if (!started) {
      started = true;
      onStart();
    }
  };
  if (URL.canParse(url) && fileTypes.test(new URL(url).pathname)) {
    const video = element("video", {
      controls: true,
      playsinline: true,
      preload: "metadata",
      src: url,
    });
    video.addEventListener("play", start);
    place.append(video);
    return place;
  }
  const address = playerUrl(url);
  if (!address) {
    return element(
      "h3",
      {},
      element(
        "a",
        {
          "aria-label": "open video link in a new tab",
          href: url,
          rel: "noopener noreferrer",
          target: "_blank",
        },
        url
      )
    );
  }
  const frame = element("iframe", {
    allow: "autoplay; encrypted-media; fullscreen; picture-in-picture",
    allowfullscreen: true,
    src: address,
    title: "Video",
  });
  const { origin } = new URL(address);
  const listen = (event: MessageEvent) => {
    if (
      event.source === frame.contentWindow &&
      event.origin === origin &&
      isStart(event.data)
    ) {
      window.removeEventListener("message", listen);
      start();
    }
  };
  const removal = new MutationObserver((_changes, observer) => {
    if (!frame.isConnected) {
      window.removeEventListener("message", listen);
      observer.disconnect();
    }
  });
  // A player that comes back to the page loads again.
  frame.addEventListener("load", () => {
    if (!started && !signal.aborted) {
      window.addEventListener("message", listen, { signal });
      removal.observe(frame.getRootNode(), { childList: true, subtree: true });
    }
    for (const message of listening) {
      frame.contentWindow?.postMessage(message, origin);
    }
  });
  place.append(frame);
  return place;
};
