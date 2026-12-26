import {
  getMediaResource,
  getMediaTitle,
  isFullscreen,
  isMediaIgnored,
} from "./elements.js";
import type { MediaAnalytics } from "./media-analytics.js";

/** Find embedded players that the page does not exclude. */
export const framesOf = (
  root: Document | Element,
  matches: (source: string) => boolean
) =>
  [...root.querySelectorAll("iframe")].filter(
    (frame) =>
      !isMediaIgnored(frame) && matches(frame.getAttribute("src") ?? "")
  );

/** Create the tracker of an embedded video and follow the size of its frame. */
export const trackFrame = (
  media: MediaAnalytics,
  name: string,
  frame: HTMLIFrameElement
) => {
  const tracker = media.createTracker(
    name,
    "Video",
    getMediaResource(frame, null)
  );
  const readSize = () => {
    tracker.setWidth(frame.clientWidth);
    tracker.setHeight(frame.clientHeight);
    tracker.setFullscreen(isFullscreen(frame));
  };
  readSize();
  window.addEventListener("resize", readSize, { signal: media.signal });
  const title = getMediaTitle(frame);
  if (title) {
    tracker.setMediaTitle(title);
  }
  return tracker;
};

/** Receive messages that come from a frame. */
export const listenToFrame = (
  signal: AbortSignal,
  frame: HTMLIFrameElement,
  listener: (event: MessageEvent) => void
) =>
  window.addEventListener(
    "message",
    (event) => {
      if (event.source && event.source === frame.contentWindow) {
        listener(event);
      }
    },
    { capture: true, signal }
  );
