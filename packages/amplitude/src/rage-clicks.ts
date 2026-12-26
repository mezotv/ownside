import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { labeled } from "./properties.js";

export interface TrackedClick {
  element: Element;
  event: PointerEvent;
  properties: Fields;
  time: number;
}
const minimumClicks = 4;
const clickWindow = 1000;
const maximumDistance = 50;

const extent = (values: number[]) => Math.max(...values) - Math.min(...values);
const isFar = (clicks: TrackedClick[]) =>
  extent(clicks.map(({ event }) => event.pageX)) > maximumDistance ||
  extent(clicks.map(({ event }) => event.pageY)) > maximumDistance;
const describe = (clicks: TrackedClick[], first: TrackedClick): Fields => {
  const end = clicks.at(-1)?.time ?? first.time;
  return {
    ...labeled({
      "Begin Time": new Date(first.time).toISOString(),
      "Click Count": clicks.length,
      Clicks: clicks.map(({ event, time }) => ({
        Time: time,
        X: event.pageX,
        Y: event.pageY,
      })),
      Duration: end - first.time,
      "End Time": new Date(end).toISOString(),
    }),
    ...first.properties,
  };
};

/** Notices several quick clicks at one place. Reports them after the last one. */
export const observeRageClicks = (
  signal: AbortSignal,
  raged: (properties: Fields, time: number) => void
) => {
  let clicks: TrackedClick[] = [];
  let cancel: (() => void) | undefined;
  const report = () => {
    cancel = undefined;
    const [first] = clicks;
    if (first) {
      raged(describe(clicks, first), first.time);
    }
  };
  const isContinued = (click: TrackedClick) => {
    const compared = clicks.at(1 - minimumClicks) ?? clicks[0];
    return (
      compared !== undefined &&
      clicks.at(-1)?.element === click.element &&
      click.time - compared.time < clickWindow &&
      !isFar([...clicks, click])
    );
  };
  return {
    add(click: TrackedClick) {
      const isWaiting = cancel !== undefined;
      cancel?.();
      cancel = undefined;
      if (isContinued(click)) {
        clicks.push(click);
      } else {
        if (isWaiting) {
          report();
        }
        clicks = [click];
      }
      if (clicks.length >= minimumClicks) {
        cancel = later(signal, clickWindow, report);
      }
    },
    /** Selecting text needs several clicks and is no sign of anger. */
    clear() {
      clicks = [];
    },
  };
};
