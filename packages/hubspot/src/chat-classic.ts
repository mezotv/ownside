import type { Fields } from "@ownside/core/values";

import { readAnswer } from "./chat-context.js";
import { readPosition } from "./chat-cookies.js";
import { addDragHandle } from "./chat-drag.js";
import {
  alignClassic,
  edgesOf,
  hasMoved,
  isDirection,
  keepPlace,
  moveFrom,
  place,
  pullInside,
  spotOf,
  stepTo,
} from "./chat-place.js";
import type { Edge, Spot } from "./chat-place.js";

interface ClassicOptions {
  answer: () => Fields;
  box: () => HTMLElement | null;
  isDraggable: () => boolean;
  moved: () => void;
  send: (type: string, data: Fields) => void;
}

/** Place a chat of the classic kind: a button in a corner that visitors may drag. */
export const classicPlace = ({
  answer,
  box,
  isDraggable,
  moved,
  send,
}: ClassicOptions) => {
  let from: Spot | undefined;
  let handle: HTMLElement | undefined;
  /** The width of the arrows that the chat shows between itself and its edge. */
  let inset = 0;

  const edge = (): Edge => {
    const { widgetLocation } = answer();
    return widgetLocation === undefined || widgetLocation === "RIGHT_ALIGNED"
      ? "right"
      : "left";
  };
  const draggable = () => (isDraggable() ? box() : null);
  const keep = (element: HTMLElement) =>
    keepPlace(element, edge(), { forgetsOrigin: true, inset });
  const tellEdges = () => {
    const element = draggable();
    if (element) {
      send("classic-widget-edges", edgesOf(element, edge()));
    }
  };
  const restore = () => {
    const element = draggable();
    const spot = element && readPosition(edge());
    if (spot) {
      place(element, edge(), spot);
    }
  };
  return {
    align() {
      const element = box();
      if (element) {
        alignClassic(element, edge());
      }
    },
    clamp() {
      const element = box();
      if (element && answer().draggable) {
        if (pullInside(element, edge())) {
          keep(element);
        }
        tellEdges();
      }
    },
    drag(phase: string | undefined, right: number, down: number) {
      const element = draggable();
      if (!element) {
        return;
      }
      if (phase === "start") {
        from = spotOf(element, edge());
      } else if (phase === "move" && from) {
        moveFrom(element, edge(), { down, from, right });
      } else if (phase === "end") {
        if (from && hasMoved(element, edge(), from)) {
          keep(element);
          moved();
        }
        from = undefined;
        tellEdges();
      }
    },
    /** Add the handle, if visitors may drag this chat. */
    prepare(signal: AbortSignal) {
      inset = 0;
      handle = undefined;
      const element = draggable();
      if (element) {
        handle = addDragHandle(element, {
          dropped() {
            moved();
            keep(element);
          },
          edge,
          signal,
        });
      }
    },
    restore,
    setArrows(side: string | undefined, width: number) {
      const element = draggable();
      if (!element) {
        return;
      }
      const next = side === "anchored" && width > 0 ? Math.round(width) : 0;
      const change = Number.isFinite(next) ? next - inset : -inset;
      inset += change;
      if (change) {
        const { bottom, horizontal } = spotOf(element, edge());
        place(element, edge(), { bottom, horizontal: horizontal - change });
      }
      tellEdges();
    },
    setHandle(state: string) {
      if (!handle || !isDraggable()) {
        return;
      }
      const look = readAnswer(answer()).isAutomatic ? `v2--${state}` : "v1";
      handle.className = `hs-drag-handle hs-drag-handle--${look}--${edge()}`;
      handle.style.setProperty("display", state === "hidden" ? "none" : "flex");
    },
    setHandleTitle(title: string) {
      handle?.setAttribute("title", title);
    },
    step(direction: string | undefined, toEnd: boolean) {
      const element = draggable();
      if (!element || direction === undefined || !isDirection(direction)) {
        return;
      }
      const before = spotOf(element, edge());
      stepTo(element, edge(), { direction, toEnd });
      if (hasMoved(element, edge(), before)) {
        keep(element);
        moved();
      }
      tellEdges();
    },
  };
};
