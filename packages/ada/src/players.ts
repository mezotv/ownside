interface Player {
  /** The page of the service that plays the video. */
  frame: (id: string) => string;
  hosts: readonly string[];
  path: RegExp;
}

const youtube = new URLSearchParams({
  cc_load_policy: "1",
  enablejsapi: "1",
  iv_load_policy: "3",
  modestbranding: "1",
  preload: "metadata",
  rel: "0",
  showinfo: "0",
}).toString();

const players: Player[] = [
  {
    frame: (id) => `https://www.youtube.com/embed/${id}?${youtube}`,
    hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
    path: /^\/(?:(?:embed|live|shorts|v)\/)?(?<id>[\w-]{11})(?:\/|$)/u,
  },
  {
    frame: (id) => `https://player.vimeo.com/video/${id}`,
    hosts: ["vimeo.com"],
    path: /\/(?<id>\d{5,})(?:\/|$)/u,
  },
  {
    frame: (id) => `https://fast.wistia.net/embed/iframe/${id}`,
    hosts: ["wistia.com", "wistia.net", "wi.st"],
    path: /\/(?:medias|iframe|embed\/iframe)\/(?<id>\w+)/u,
  },
  {
    frame: (id) => `https://open.spotify.com/embed/${id}`,
    hosts: ["open.spotify.com"],
    path: /\/(?:embed\/)?(?<id>(?:album|artist|episode|playlist|show|track)\/\w+)/u,
  },
  {
    frame: (id) =>
      `https://player.twitch.tv/?autoplay=false&parent=${encodeURIComponent(location.hostname)}&video=v${id}`,
    hosts: ["twitch.tv"],
    path: /\/videos\/(?<id>\d+)/u,
  },
  {
    frame: (id) =>
      `https://player.twitch.tv/?autoplay=false&channel=${id}&parent=${encodeURIComponent(location.hostname)}`,
    hosts: ["twitch.tv"],
    path: /^\/(?<id>\w{3,})\/?$/u,
  },
  {
    frame: (id) => `https://www.tiktok.com/player/v1/${id}`,
    hosts: ["tiktok.com"],
    path: /\/video\/(?<id>\d+)/u,
  },
];

const belongs = (host: string, owner: string) =>
  host === owner || host.endsWith(`.${owner}`);

/** The address of a page that plays a video, for services that offer one. */
export const playerFor = (address: string) => {
  if (!URL.canParse(address)) {
    return;
  }
  const { hostname, pathname, searchParams } = new URL(address);
  const video = searchParams.get("v");
  for (const { frame, hosts, path } of players) {
    if (hosts.some((owner) => belongs(hostname, owner))) {
      const id =
        video && /^[\w-]{11}$/u.test(video) && hosts.includes("youtube.com")
          ? video
          : path.exec(pathname)?.groups?.id;
      if (id) {
        return frame(id);
      }
    }
  }
};
