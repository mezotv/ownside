import { reportError } from "../page.js";
import { getFirstParentWithClass } from "./elements.js";
import type { MediaTracker } from "./media-tracker.js";

/** What an account can name in the playlist of JW Player or Flowplayer. */
interface PlaylistItem {
  file?: string;
  fv_title?: string;
  matomoResource?: string;
  matomoTitle?: string;
  piwikResource?: string;
  piwikTitle?: string;
  title?: string;
}
export interface JwPlayer {
  getDuration: () => number;
  getFullscreen: () => boolean;
  getHeight: () => number;
  getItem?: () => number | undefined;
  getPlaylistItem?: () => PlaylistItem | undefined;
  getPosition: () => number;
  getState: () => string;
  getWidth: () => number;
  off?: (event: string, listener: () => void) => void;
  on?: (event: string, listener: () => void) => void;
}
export interface FlowPlayer {
  off?: (event: string, listener: () => void) => void;
  on?: (event: string, listener: () => void) => void;
  video?: PlaylistItem;
}
/** Flowplayer finds a player, or runs an extension on every player. */
type FlowFactory = (
  target?: Element | ((player?: FlowPlayer) => void)
) => FlowPlayer | undefined;
interface Sound {
  _a?: HTMLAudioElement | null;
  isHTML5?: boolean;
}
export interface PlayerGlobals extends Window {
  Plyr?: () => void;
  flowplayer?: FlowFactory;
  jwplayer?: (element?: Element) => JwPlayer | undefined;
  paella?: { opencast?: { _episode?: { dcTitle?: string } } };
  soundManager?: { sounds?: Record<string, Sound> };
}
export const host = (): PlayerGlobals => window;

export const resourceOf = (item: PlaylistItem | undefined) =>
  item?.matomoResource || item?.piwikResource;
export const titleOf = (item: PlaylistItem | undefined) =>
  item?.matomoTitle || item?.piwikTitle || item?.title;

const jwItem = (element: Element) => {
  if (!host().jwplayer) {
    return;
  }
  const outer =
    getFirstParentWithClass(element, "jwplayer", 3) ??
    getFirstParentWithClass(element, "jwplayer-video", 3)?.children[0];
  try {
    return outer && host().jwplayer?.(outer)?.getPlaylistItem?.();
  } catch (error) {
    reportError(`Matomo could not read a JW Player playlist: ${String(error)}`);
  }
};
const flowItem = (element: Element) => {
  const outer =
    host().flowplayer && getFirstParentWithClass(element, "flowplayer", 4);
  return outer ? host().flowplayer?.(outer)?.video : undefined;
};

/** Use the media address that an account names in its playlist. */
export const applyPlaylistResource = (
  element: Element,
  tracker: MediaTracker
) => {
  for (const item of [jwItem(element), flowItem(element)]) {
    const resource = resourceOf(item);
    if (resource) {
      tracker.setResource(resource);
    }
  }
};

/** Use a title from a known player around the element. */
export const applyPlayerTitle = (element: Element, tracker: MediaTracker) => {
  const item = flowItem(element);
  const engage = document.querySelector<HTMLElement>(
    "#engage_basic_description_title"
  );
  tracker.mediaTitle ||=
    titleOf(jwItem(element)) ||
    titleOf(item) ||
    item?.fv_title ||
    (
      engage?.textContent || host().paella?.opencast?._episode?.dcTitle
    )?.trim() ||
    tracker.mediaTitle;
};
