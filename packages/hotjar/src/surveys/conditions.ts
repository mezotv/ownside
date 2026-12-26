import { later } from "@ownside/core/client";
import { documentHeight } from "@ownside/core/page";

import { windowSize } from "../interactions.js";
import type { Candidate } from "./model.js";

interface Point {
  x: number;
  y: number;
}

/** Whether a pointer that left through the top of the window was moving to the tabs. */
export const isLeaving = (
  older: Point | undefined,
  newer: Point | undefined,
  width: number
) => {
  if (!older || !newer || newer.y >= older.y) {
    return false;
  }
  if (older.x === newer.x) {
    return true;
  }
  // Hotjar divides before it subtracts. The result decides who sees a survey, so keep it.
  const slope = older.y - newer.y / older.x - newer.x;
  const crossing = -(older.y - slope * older.x) / slope;
  return crossing > 0 && crossing < width;
};

const onAbandon = (signal: AbortSignal, show: () => void) => {
  const points: Point[] = [];
  document.addEventListener(
    "mousemove",
    ({ clientX, clientY }) => {
      points.push({ x: clientX, y: clientY });
      if (points.length > 2) {
        const [, previous, newest] = points;
        const still = previous?.x === newest?.x && previous?.y === newest?.y;
        points.splice(still ? 2 : 0, 1);
      }
    },
    { signal }
  );
  document.addEventListener(
    "mouseout",
    ({ clientY, relatedTarget }) => {
      const outside = !(
        relatedTarget instanceof Node && document.contains(relatedTarget)
      );
      const [older, newer] = points;
      if (
        outside &&
        Math.trunc(clientY) <= 0 &&
        isLeaving(older, newer, window.innerWidth)
      ) {
        show();
      }
    },
    { signal }
  );
};
const onScroll = (signal: AbortSignal, show: () => void) => {
  window.addEventListener(
    "scroll",
    () => {
      if ((window.scrollY + windowSize().height) / documentHeight() >= 0.5) {
        show();
      }
    },
    { signal }
  );
};

/** Show a survey once, as soon as the visitor does what its settings ask for. */
export const showWhenDue = (
  signal: AbortSignal,
  { condition, delay, display }: Candidate,
  show: () => void
) => {
  const waiting = new AbortController();
  const lifetime = AbortSignal.any([signal, waiting.signal]);
  const showOnce = () => {
    waiting.abort();
    show();
  };
  switch (display === "inline" ? "immediate" : condition) {
    case "immediate": {
      show();
      break;
    }
    case "delay": {
      later(lifetime, delay * 1000, show);
      break;
    }
    case "scroll": {
      onScroll(lifetime, showOnce);
      break;
    }
    case "abandon": {
      onAbandon(lifetime, showOnce);
      break;
    }
    // Hotjar does not show surveys with a condition that it does not know.
    default:
  }
};
