import { readPosition, removePosition, savePosition } from "./chat-cookies.js";

/** The side of the window from which a chat measures its place. */
export type Edge = "left" | "right";
export interface Spot {
  bottom: number;
  horizontal: number;
}
interface Size {
  height: number;
  width: number;
}
export type Direction = "down" | "left" | "right" | "up";

/** How far a floating card stays above the lower end of the window. */
const cardGap = 32;
const stepShare = 0.1;
const alignments = {
  center: "widget-align-center",
  left: "widget-align-left",
  right: "widget-align-right",
};
const raised = "widget-spotlight-positioned";

const viewport = (): Size => {
  const root = document.scrollingElement;
  return root
    ? { height: root.clientHeight, width: root.clientWidth }
    : {
        height: window.innerHeight,
        width: document.documentElement.clientWidth,
      };
};
/** The room between the element and the far ends of the window. */
const roomFor = (element: HTMLElement): Spot => {
  const { height, width } = viewport();
  return {
    bottom: Math.max(height - element.clientHeight, 0),
    horizontal: Math.max(width - element.clientWidth, 0),
  };
};
const within = (value: number, limit: number) =>
  Math.min(Math.max(value, 0), limit);

export const spotOf = (element: HTMLElement, edge: Edge): Spot => {
  const { bottom, left, right } = element.getBoundingClientRect();
  const { height, width } = viewport();
  return {
    bottom: height - bottom,
    horizontal: edge === "left" ? left : width - right,
  };
};
export const place = (element: HTMLElement, edge: Edge, spot: Spot) => {
  element.style.setProperty(edge, `${spot.horizontal}px`, "important");
  element.style.setProperty("bottom", `${spot.bottom}px`, "important");
};
/** Place the element, but keep all of it in the window. */
export const placeInside = (element: HTMLElement, edge: Edge, spot: Spot) => {
  const room = roomFor(element);
  place(element, edge, {
    bottom: within(spot.bottom, room.bottom),
    horizontal: within(spot.horizontal, room.horizontal),
  });
};
/** Move the element from where a drag began. */
export const moveFrom = (
  element: HTMLElement,
  edge: Edge,
  { from, right, down }: { down: number; from: Spot; right: number }
) => {
  if (Number.isFinite(right) && Number.isFinite(down)) {
    placeInside(element, edge, {
      bottom: from.bottom - down,
      horizontal: from.horizontal + (edge === "left" ? right : -right),
    });
  }
};
export const hasMoved = (element: HTMLElement, edge: Edge, from: Spot) => {
  const spot = spotOf(element, edge);
  return spot.bottom !== from.bottom || spot.horizontal !== from.horizontal;
};
export const clearPlace = (
  element: HTMLElement,
  edges: readonly Edge[] = ["left", "right"]
) => {
  for (const edge of edges) {
    element.style.removeProperty(edge);
  }
  element.style.removeProperty("bottom");
};
/** Bring an element back that a smaller window has cut off. */
export const pullInside = (element: HTMLElement, edge: Edge) => {
  const { left, right, top } = element.getBoundingClientRect();
  const { width } = viewport();
  const room = roomFor(element);
  const isTooHigh = top < 0;
  const isTooWide = (edge === "right" ? left : width - right) < 0;
  if (isTooHigh) {
    element.style.setProperty("bottom", `${room.bottom}px`, "important");
  }
  if (isTooWide) {
    element.style.setProperty(edge, `${room.horizontal}px`, "important");
  }
  return isTooHigh || isTooWide;
};

/** A step that ends close to the end of the window goes all the way. */
const settle = (
  { from, to }: { from: number; to: number },
  limit: number,
  step: number
) => {
  const near = step / 4;
  if (to > from && limit - to < near) {
    return limit;
  }
  return to < from && to < near ? 0 : to;
};
const directions = new Map<string, { down: number; right: number }>([
  ["down", { down: 1, right: 0 }],
  ["left", { down: 0, right: -1 }],
  ["right", { down: 0, right: 1 }],
  ["up", { down: -1, right: 0 }],
]);
export const isDirection = (value: string | undefined) =>
  directions.has(value ?? "");
export const stepTo = (
  element: HTMLElement,
  edge: Edge,
  { direction, toEnd }: { direction: string; toEnd: boolean }
) => {
  const way = directions.get(direction);
  if (!way) {
    return;
  }
  const share = toEnd ? 1 : stepShare;
  const { height, width } = viewport();
  const room = roomFor(element);
  const from = spotOf(element, edge);
  const right = way.right * Math.round(width * share);
  const horizontal = within(
    from.horizontal + (edge === "left" ? right : -right),
    room.horizontal
  );
  const bottom = within(
    from.bottom - way.down * Math.round(height * share),
    room.bottom
  );
  place(element, edge, {
    bottom: settle(
      { from: from.bottom, to: bottom },
      room.bottom,
      height * share
    ),
    horizontal: settle(
      { from: from.horizontal, to: horizontal },
      room.horizontal,
      width * share
    ),
  });
};
/** Which ends of the window the chat touches, and the room beside it. */
export const edgesOf = (element: HTMLElement, edge: Edge) => {
  const { bottom, horizontal } = spotOf(element, edge);
  const room = roomFor(element);
  const isNear = horizontal <= 1;
  const isFar = horizontal >= room.horizontal - 1;
  const { left, right } = element.getBoundingClientRect();
  return {
    atBottom: bottom <= 1,
    atLeft: edge === "left" ? isNear : isFar,
    atRight: edge === "right" ? isNear : isFar,
    atTop: bottom >= room.bottom - 1,
    roomLeft: Math.max(Math.round(left), 0),
    roomRight: Math.max(Math.round(viewport().width - right), 0),
  };
};

const pixels = (length: string) => Math.trunc(Number(length.replace("px", "")));
/** Remember where the visitor left the chat, without the arrows beside it. */
export const keepPlace = (
  element: HTMLElement,
  edge: Edge,
  { inset = 0, forgetsOrigin = false } = {}
) => {
  const style = getComputedStyle(element);
  const spot = {
    bottom: pixels(style.bottom),
    horizontal: pixels(style[edge]) + inset,
  };
  if (forgetsOrigin && spot.bottom === 0 && spot.horizontal === 0) {
    clearPlace(element, [edge]);
    removePosition(edge);
  } else {
    savePosition(edge, spot);
  }
};

const clearAlignment = ({ classList }: HTMLElement) =>
  classList.remove(...Object.values(alignments));
/** Put a classic chat on its side of the window. */
export const alignClassic = (element: HTMLElement, edge: Edge) => {
  clearAlignment(element);
  element.classList.remove(raised);
  element.classList.add(alignments[edge]);
};
export interface CardPlace {
  /** The card touches the end of the window. */
  isDocked: boolean;
  side: Edge | "center";
}
export const alignCard = (
  element: HTMLElement,
  { isDocked, side }: CardPlace
) => {
  clearAlignment(element);
  clearPlace(element);
  element.style.removeProperty("transform");
  element.classList.add(alignments[side]);
  element.classList.toggle(raised, side !== "center" && !isDocked);
};

/** Place a floating card where it was, or in the middle. */
export const placeCard = (element: HTMLElement, current?: Spot) => {
  const saved = current ? undefined : readPosition("left");
  element.style.setProperty("transform", "none", "important");
  if (saved) {
    place(element, "left", saved);
    return;
  }
  const spot = current ?? {
    bottom: cardGap,
    horizontal: (viewport().width - element.clientWidth) / 2,
  };
  place(element, "left", {
    bottom: Math.max(cardGap, spot.bottom),
    horizontal: Math.max(0, spot.horizontal),
  });
  if (current) {
    keepPlace(element, "left");
  }
};
/** Turn a card that was attached to the window into a floating one. */
export const floatCard = (element: HTMLElement) => {
  const isAligned = Object.values(alignments).some((name) =>
    element.classList.contains(name)
  );
  const current = isAligned ? spotOf(element, "left") : undefined;
  clearAlignment(element);
  element.classList.remove(raised);
  placeCard(element, current);
};
export const detachCard = (element: HTMLElement) => {
  clearAlignment(element);
  element.classList.remove(raised);
};
