import { eventNode, isDocument, isElement, isTag } from "./dom.js";
import type { Observer } from "./observer.js";
import { throttle } from "./patch.js";
import { IncrementalSource, MediaAction } from "./protocol.js";
import type { SelectionData } from "./protocol.js";

/** Report final scroll positions, at most once per interval. */
export const observeScroll = (
  root: Document | ShadowRoot,
  observer: Observer,
  interval = 100
) => {
  const moved = new Set<Node>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = observer.guard(() => {
    timer = undefined;
    for (const node of moved) {
      const element = isDocument(node) ? node.scrollingElement : node;
      const id = observer.mirror.id(node);
      if (
        id !== -1 &&
        element &&
        isElement(element) &&
        !observer.privacy.blockedTree(node)
      ) {
        observer.emit({
          id,
          source: IncrementalSource.Scroll,
          x: element.scrollLeft,
          y: element.scrollTop,
        });
      }
    }
    moved.clear();
  });
  const stop = observer.listen(
    root,
    ["scroll"],
    observer.guard((event) => {
      const node = eventNode(event);
      if (node && !observer.privacy.blockedTree(node)) {
        moved.add(node);
        timer ??= setTimeout(flush, interval);
      }
    })
  );
  return () => {
    clearTimeout(timer);
    stop();
  };
};

export const observeViewport = (view: Window, observer: Observer) => {
  let width = view.innerWidth;
  let height = view.innerHeight;
  const { call, cancel } = throttle(
    observer.guard(() => {
      if (width === view.innerWidth && height === view.innerHeight) {
        return;
      }
      width = view.innerWidth;
      height = view.innerHeight;
      observer.emit({
        height,
        source: IncrementalSource.ViewportResize,
        width,
      });
    }),
    200
  );
  const stop = observer.listen(view, ["resize"], () => call());
  return () => {
    cancel();
    stop();
  };
};

const mediaTypes = new Map([
  ["play", MediaAction.Play],
  ["pause", MediaAction.Pause],
  ["seeked", MediaAction.Seeked],
  ["volumechange", MediaAction.VolumeChange],
  ["ratechange", MediaAction.RateChange],
]);

export const observeMedia = (
  root: Document | ShadowRoot,
  observer: Observer,
  interval = 500
) => {
  const report = observer.guard((event: Event) => {
    const node = event.target;
    const type = mediaTypes.get(event.type);
    // SAFETY: Media events are dispatched at elements only.
    const element = node as Element | null;
    if (
      type === undefined ||
      !element ||
      !(isTag(element, "video") || isTag(element, "audio")) ||
      observer.privacy.blockedTree(element)
    ) {
      return;
    }
    const id = observer.mirror.id(element);
    if (id !== -1) {
      const { currentTime, loop, muted, playbackRate, volume } = element;
      observer.emit({
        currentTime,
        id,
        loop,
        muted,
        playbackRate,
        source: IncrementalSource.MediaInteraction,
        type,
        volume,
      });
    }
  });
  // Dragging a slider repeats these events. State changes are never sampled.
  const slow = throttle(report, interval);
  const stops = [
    observer.listen(root, ["play", "pause", "ratechange"], report),
    observer.listen(root, ["seeked", "volumechange"], slow.call),
  ];
  return () => {
    slow.cancel();
    for (const stop of stops) {
      stop();
    }
  };
};

export const observeSelection = (target: Document, observer: Observer) => {
  let collapsed = true;
  return observer.listen(
    target,
    ["selectionchange"],
    observer.guard(() => {
      const selection = target.getSelection();
      if (!selection || (collapsed && selection.isCollapsed)) {
        return;
      }
      collapsed = selection.isCollapsed;
      const ranges: SelectionData["ranges"] = [];
      for (let index = 0; index < selection.rangeCount; index += 1) {
        const range = selection.getRangeAt(index);
        const start = observer.mirror.id(range.startContainer);
        const end = observer.mirror.id(range.endContainer);
        if (
          start !== -1 &&
          end !== -1 &&
          !observer.privacy.blockedTree(range.startContainer) &&
          !observer.privacy.blockedTree(range.endContainer)
        ) {
          ranges.push({
            end,
            endOffset: range.endOffset,
            start,
            startOffset: range.startOffset,
          });
        }
      }
      observer.emit({ ranges, source: IncrementalSource.Selection });
    })
  );
};
