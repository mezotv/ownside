import { later } from "@ownside/core/client";
import { eventNode } from "@ownside/replay/dom";

import { isClickable, visibleText } from "./clickable.js";
import type { DeadClicks } from "./dead-clicks.js";
import { attributeOf, isElement, nameOf } from "./dom.js";
import type { Item, Items } from "./items.js";
import { arrayOf, inspect, member } from "./items.js";
import { listen } from "./listen.js";
import type { Mirror } from "./mirror.js";
import { describePath } from "./selectors.js";
import type { PathStep } from "./selectors.js";
import type { Sink } from "./sink.js";

const moveInterval = 20;
const mostMoves = 20;
const moveDelay = 50;
const longestText = 50;
const rageClicks = 6;
const rageTime = 2000;
const rageDistance = 0.2;

interface PointerOptions {
  deadClicks: DeadClicks;
  mirror: Mirror;
  /** Hold a click until it is recorded, because it can unload the page. */
  onClick: () => void;
  signal: AbortSignal;
  sink: Sink;
}
interface PointerDetails {
  button: number | undefined;
  clientX: number;
  clientY: number;
  /** Components around the target, which the React plugin adds to the event. */
  names: () => Item;
  target: Node;
  touches: number;
}
interface Click {
  clientX: number;
  clientY: number;
  nodeId: number | undefined;
}
const mouseTypes = [
  "mouseup",
  "mousedown",
  "click",
  "contextmenu",
  "dblclick",
  "focus",
  "blur",
] as const;
const touchTypes = ["touchstart", "touchmove", "touchend"] as const;

const describeTarget = (node: Node) => {
  if (!isElement(node)) {
    return "document";
  }
  const name = nameOf(node).toLowerCase();
  const id = attributeOf(node, "id");
  const className = attributeOf(node, "class");
  if (id) {
    return `${name}#${id}`;
  }
  return className ? `${name}.${className}` : name;
};
const namesOf = (event: Event) => () => member(inspect(event), "__lrName");

/** Collect mouse positions and send them in groups. */
const createMoves = (mirror: Mirror, sink: Sink, signal: AbortSignal) => {
  let moves: {
    clientX: number;
    clientY: number;
    nodeId: number | undefined;
    time: number;
  }[] = [];
  let last = Number.NEGATIVE_INFINITY;
  let cancel: (() => void) | undefined;
  const send = () => {
    const batch = moves;
    moves = [];
    sink.add("browser.MouseEvent", () => {
      const now = performance.now();
      return {
        eventType: "MOUSEMOVE",
        moves: batch.map(({ time, ...move }) => ({
          ...move,
          timeOffset: Math.round((now - time) * 1000) / 1000,
        })),
      };
    });
  };
  return (event: MouseEvent) => {
    const time = performance.now();
    if (time - last < moveInterval) {
      return;
    }
    last = time;
    cancel?.();
    moves.push({
      clientX: Math.round(event.clientX),
      clientY: Math.round(event.clientY),
      nodeId: mirror.idOf(eventNode(event)),
      time,
    });
    if (moves.length >= mostMoves) {
      send();
    }
    cancel = later(signal, moveDelay, () => {
      if (moves.length > 0) {
        send();
      }
    });
  };
};

const createRageDetector = () => {
  let times: number[] = [];
  let last: Click | undefined;
  let isRaging = false;
  /** True for the click that completes a series. */
  return (click: Click, time: number) => {
    const isRepeated =
      last !== undefined &&
      (last.nodeId === click.nodeId ||
        (Math.abs(last.clientX - click.clientX) <=
          rageDistance * window.innerWidth &&
          Math.abs(last.clientY - click.clientY) <=
            rageDistance * window.innerHeight));
    times = isRepeated ? [...times, time].slice(-rageClicks) : [];
    last = click;
    const wasRaging = isRaging;
    isRaging = times.length === rageClicks && (times[0] ?? 0) > time - rageTime;
    return isRaging && !wasRaging;
  };
};

/** Record clicks, touches, focus and the way of the mouse. */
export const observePointer = ({
  deadClicks,
  mirror,
  onClick,
  signal,
  sink,
}: PointerOptions) => {
  const isRageClick = createRageDetector();
  let clicks = 0;
  const notePress = (
    id: number,
    type: string,
    { target, touches }: PointerDetails,
    path: readonly PathStep[],
    event: MouseEvent | undefined
  ) => {
    if (type === "TOUCHSTART" && touches > 1 && nameOf(target) === "A") {
      deadClicks.touchNewTab(id);
    }
    if (
      type === "MOUSEDOWN" &&
      isClickable(target, path, event) &&
      !deadClicks.isNewTabTouch(id)
    ) {
      deadClicks.press(id);
    }
  };
  const record = (
    type: string,
    details: PointerDetails,
    event?: MouseEvent
  ) => {
    const time = Date.now();
    const { button, clientX, clientY, names, target } = details;
    const entry = mirror.get(target);
    const isTainted = entry?.isTainted ?? false;
    const { href } = window.location;
    const path = describePath(target);
    const data: Items = {
      button,
      clientX,
      clientY,
      domTarget: isTainted ? "" : describeTarget(target),
      eventType: type,
      nodeId: entry?.id,
      nodePath: isTainted ? [] : path,
      url: sink.sanitizeUrl(href),
    };
    if (isTainted) {
      data.componentTree = [];
      data.text = "";
    }
    if (entry) {
      notePress(entry.id, type, details, path, event);
    }
    clicks += 1;
    const id = clicks;
    if (type === "CLICK") {
      if (entry && deadClicks.isPressed(entry.id)) {
        deadClicks.register(id);
      }
      if (isRageClick({ clientX, clientY, nodeId: entry?.id }, time)) {
        data.isRageClick = true;
      }
    }
    const hasText =
      type === "CLICK" && entry?.isTainted === false && isElement(target);
    if (hasText) {
      data.text = visibleText(target, mirror)
        .trim()
        .slice(0, longestText)
        .trim();
    }
    const add = () => {
      sink.add(
        "browser.MouseEvent",
        ({ seqID }) => {
          const list = names();
          if (hasText && Array.isArray(list)) {
            data.componentTree = arrayOf(list);
          }
          if (type === "CLICK") {
            onClick();
            deadClicks.describe(id, { data, seqID, time });
          }
          return data;
        },
        { time }
      );
    };
    // The page adds its component names while it handles the event.
    later(signal, 0, add);
  };
  for (const type of mouseTypes) {
    listen(document, type, signal, (event) => {
      const target = eventNode(event);
      if (!target) {
        return;
      }
      const mouse = event instanceof MouseEvent ? event : undefined;
      record(
        type.toUpperCase(),
        {
          button: mouse?.button,
          clientX: Math.round(mouse?.clientX ?? 0),
          clientY: Math.round(mouse?.clientY ?? 0),
          names: namesOf(event),
          target,
          touches: 0,
        },
        mouse
      );
    });
  }
  for (const type of touchTypes) {
    listen(document, type, signal, (event) => {
      const target = eventNode(event);
      const touch = event.touches[0] ?? event.changedTouches[0];
      if (target && touch) {
        record(type.toUpperCase(), {
          button: 0,
          clientX: Math.round(touch.clientX),
          clientY: Math.round(touch.clientY),
          names: namesOf(event),
          target,
          touches: event.touches.length,
        });
      }
    });
  }
  listen(document, "mousemove", signal, createMoves(mirror, sink, signal));
};
