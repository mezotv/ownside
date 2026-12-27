import { every, later } from "@ownside/core/client";

import { boxOf } from "./elements.js";

type Seen = (element: HTMLElement) => void;
interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}
interface Entry {
  box: Box;
  seen: Seen;
  since?: number;
}

const checkEvery = 250;
const measureEvery = 5000;
const retryEvery = 1500;
const scrollPause = 150;
const visibleFor = 500;
const visibleShare = 0.3;

const hasSize = ({ offsetHeight, offsetWidth }: HTMLElement) =>
  offsetWidth > 0 && offsetHeight > 0;
/** Where an element is on the page, whatever the scroll position. */
const placeOf = (element: HTMLElement): Box => {
  const { bottom, left, right, top } = boxOf(element);
  return {
    bottom: bottom + scrollY,
    left: left + scrollX,
    right: right + scrollX,
    top: top + scrollY,
  };
};
/** The visible part of a side: the start and the end count separately. */
const shareOf = (
  start: number,
  end: number,
  viewStart: number,
  viewSize: number
) => {
  const size = end - start;
  return (
    Math.min(1, (end - viewStart) / size) *
    Math.min(1, (viewStart + viewSize - start) / size)
  );
};
const isInView = ({ bottom, left, right, top }: Box) =>
  right >= scrollX &&
  left <= scrollX + innerWidth &&
  bottom >= scrollY &&
  top <= scrollY + innerHeight &&
  shareOf(left, right, scrollX, innerWidth) >= visibleShare &&
  shareOf(top, bottom, scrollY, innerHeight) >= visibleShare;

/**
 * Tell once when an element was at least 30% visible for half a second. Positions
 * are measured every five seconds, as Dynamic Yield does.
 */
export const createVisibility = (signal: AbortSignal) => {
  const watched = new Map<HTMLElement, Entry>();
  const hidden = new Map<HTMLElement, Seen>();
  let round: AbortController | undefined;
  let cancelRetry: (() => void) | undefined;

  const check = () => {
    // One time for all, so that elements that appeared together keep their order.
    const now = Date.now();
    // The latest units come first.
    for (const [element, entry] of [...watched].toReversed()) {
      if (!hasSize(element)) {
        continue;
      }
      if (!isInView(entry.box)) {
        delete entry.since;
      } else if (entry.since === undefined) {
        entry.since = now;
      } else if (now - entry.since > visibleFor) {
        watched.delete(element);
        entry.seen(element);
      }
    }
    if (!watched.size) {
      round?.abort();
      round = undefined;
    }
  };
  const measure = () => {
    for (const [element, entry] of watched) {
      entry.box = placeOf(element);
    }
  };
  const start = () => {
    round = new AbortController();
    const life = AbortSignal.any([signal, round.signal]);
    let cancel: (() => void) | undefined;
    every(life, checkEvery, check);
    every(life, measureEvery, measure);
    window.addEventListener(
      "scroll",
      () => {
        cancel?.();
        cancel = later(life, scrollPause, check);
      },
      { signal: life }
    );
  };
  const watch = (element: HTMLElement, seen: Seen) => {
    if (!hasSize(element)) {
      hidden.set(element, seen);
      cancelRetry ??= every(signal, retryEvery, () => {
        for (const [item, itemSeen] of hidden) {
          if (hasSize(item)) {
            hidden.delete(item);
            watch(item, itemSeen);
          }
        }
        if (!hidden.size) {
          cancelRetry?.();
          cancelRetry = undefined;
        }
      });
      return;
    }
    const box = placeOf(element);
    if (box.bottom < scrollY) {
      seen(element);
      return;
    }
    watched.set(element, { box, seen });
    if (!round) {
      start();
    }
  };
  return watch;
};
