import { later } from "@ownside/core/client";
import { eventNode } from "@ownside/replay/dom";

import { isElement } from "./dom.js";
import type { Items } from "./items.js";
import { listen } from "./listen.js";
import { describePath } from "./selectors.js";
import type { Sink } from "./sink.js";

const interval = 100;
const shortest = 100;
const farthest = 50;
const mostHovers = 30;
const idle = 5000;

interface Hover {
  offsetX: number;
  offsetY: number;
  target: Element | undefined;
  time: number;
  timeSpent: number;
}
const describe = ({ offsetX, offsetY, target, timeSpent }: Hover): Items => ({
  nodePath: target ? describePath(target) : [],
  offsetX,
  offsetY,
  timeSpent,
});
const isNew = (next: Hover, last: Hover | undefined) =>
  next.timeSpent >= shortest &&
  (!last ||
    (next.target !== undefined && next.target !== last.target) ||
    Math.abs(next.offsetX - last.offsetX) +
      Math.abs(next.offsetY - last.offsetY) >
      farthest);

/** Record where the mouse rests, and for how long. */
export const observeHovers = (sink: Sink, signal: AbortSignal) => {
  let hovers: Items[] = [];
  let current: Hover | undefined;
  let last = performance.now();
  let lastCall = Number.NEGATIVE_INFINITY;
  let cancel: (() => void) | undefined;
  const read = (event: MouseEvent): Hover | undefined => {
    const clientX = Math.round(event.clientX);
    const clientY = Math.round(event.clientY);
    if (!clientX || !clientY) {
      return;
    }
    const node = eventNode(event);
    const target = node && isElement(node) ? node : undefined;
    const box = target?.getBoundingClientRect();
    return {
      offsetX: clientX - Math.round(box?.x ?? 0),
      offsetY: clientY - Math.round(box?.y ?? 0),
      target,
      time: last,
      timeSpent: Math.round((performance.now() - last) * 1000) / 1000,
    };
  };
  const settle = () => {
    if (current?.timeSpent) {
      hovers.push(describe(current));
    }
    current = undefined;
  };
  const send = () => {
    const batch = hovers;
    hovers = [];
    sink.add("browser.MouseEvent", () => ({
      eventType: "MOUSEHOVER",
      hovers: batch,
      url: sink.sanitizeUrl(window.location.href),
    }));
  };
  listen(document, "mousemove", signal, (event) => {
    const now = performance.now();
    if (now - lastCall < interval) {
      return;
    }
    lastCall = now;
    cancel?.();
    const next = read(event);
    if (next && isNew(next, current)) {
      settle();
      current = next;
    } else if (current) {
      current.timeSpent = now - current.time;
    } else {
      current = next;
    }
    last = now;
    if (hovers.length >= mostHovers) {
      send();
    }
    cancel = later(signal, idle, () => {
      if (!current) {
        return;
      }
      last = performance.now();
      current.timeSpent = last - current.time;
      settle();
      if (hovers.length > 0) {
        send();
      }
    });
  });
};
