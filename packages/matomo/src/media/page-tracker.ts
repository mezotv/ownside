import type { MediaAnalytics } from "./media-analytics.js";
import { MediaTracker } from "./media-tracker.js";
import type { MediaType } from "./media-tracker.js";

type PageTracker = new (
  player: string,
  type: MediaType,
  resource?: string | null
) => MediaTracker;

/** The class that pages use for players that Matomo does not know. */
export const pageTracker = (media: MediaAnalytics): PageTracker =>
  class PageMediaTracker extends MediaTracker {
    constructor(player: string, type: MediaType, resource?: string | null) {
      super(media, player, type, resource);
    }
  };
