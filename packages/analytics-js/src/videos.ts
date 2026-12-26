import type { VideoTracker } from "./video-details.js";
import { vimeo } from "./vimeo.js";
import { youTube } from "./youtube.js";

/** Player classes that an account can enable. A page creates one per player. */
export const videoPlugins = (track: VideoTracker) => ({
  VimeoAnalytics: vimeo(track),
  YouTubeAnalytics: youTube(track),
});
export type VideoPlugins = ReturnType<typeof videoPlugins>;
