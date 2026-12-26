import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  chatCookies,
  lifetimes,
  readChatCookie,
  readPosition,
  saveChatCookie,
} from "./chat-cookies.js";
import { chatNames } from "./chat-look.js";
import {
  alignCard,
  clearPlace,
  detachCard,
  floatCard,
  hasMoved,
  keepPlace,
  moveFrom,
  placeCard,
  pullInside,
  spotOf,
} from "./chat-place.js";
import type { CardPlace, Spot } from "./chat-place.js";

const sides = new Map<string, CardPlace["side"]>([
  ["aligned-left", "left"],
  ["aligned-right", "right"],
  ["centered", "center"],
  ["pin-left", "left"],
  ["pin-right", "right"],
]);
const floating = "floating";
const gate = "LiveChat:SpotlightPosition";

interface SpotlightOptions {
  answer: () => Fields;
  box: () => HTMLElement | null;
  isOpen: () => boolean;
  /** The visitor put the card in another place. */
  moved: () => void;
  signal: AbortSignal;
}

const isExpanded = (element: HTMLElement) =>
  element.classList.contains(chatNames.isExpanded);

/** Place a chat of the spotlight kind: a card in the middle, at a side or afloat. */
export const spotlightPlace = ({
  answer,
  box,
  isOpen,
  moved,
  signal,
}: SpotlightOptions) => {
  let layout: string | undefined;
  let from: Spot | undefined;
  let hasPlace = false;
  let cancelAlign: (() => void) | undefined;

  const maySit = () => fieldsOf(answer().gates)[gate] === true;
  const permitted = (name: string | undefined) => {
    const isKnown = name === floating || sides.has(name ?? "");
    const needsGate = name === "aligned-left" || name === "aligned-right";
    return isKnown && (!needsGate || maySit()) ? name : undefined;
  };
  const isFloating = () => layout === floating;
  const isAfloat = () => isFloating() && isOpen();
  const sideOf = (): CardPlace => {
    const isPinned = layout === "pin-left" || layout === "pin-right";
    if (!isOpen() && isFloating()) {
      return { isDocked: false, side: "right" };
    }
    const chosen = sides.get(layout ?? "");
    if (chosen) {
      return { isDocked: isPinned && isOpen(), side: chosen };
    }
    const { position } = fieldsOf(fieldsOf(answer().message).spotlightConfig);
    const isSide = position === "left" || position === "right";
    return { isDocked: false, side: maySit() && isSide ? position : "center" };
  };
  const align = () => {
    const element = box();
    if (!element) {
      return;
    }
    if (isAfloat()) {
      floatCard(element);
      hasPlace ||= readPosition("left") !== undefined;
    } else {
      alignCard(element, sideOf());
    }
  };
  return {
    align,
    /** The window became smaller. */
    clamp() {
      const element = box();
      if (
        element &&
        isAfloat() &&
        !isExpanded(element) &&
        pullInside(element, "left") &&
        (hasPlace || readPosition("left"))
      ) {
        keepPlace(element, "left");
      }
    },
    drag(phase: string | undefined, right: number, down: number) {
      const element = box();
      if (!element || !isFloating()) {
        return;
      }
      if (!isOpen()) {
        from = undefined;
      } else if (phase === "start") {
        from = spotOf(element, "left");
      } else if (phase === "move" && from) {
        moveFrom(element, "left", { down, from, right });
      } else if (phase === "end") {
        if (from && hasMoved(element, "left", from)) {
          keepPlace(element, "left");
          hasPlace = true;
          moved();
        }
        from = undefined;
      }
    },
    /** A picture fills the window. The card returns to its place afterwards. */
    expand(element: HTMLElement) {
      if (isAfloat()) {
        if (hasPlace) {
          keepPlace(element, "left");
        }
        clearPlace(element, ["left"]);
      }
    },
    get layout() {
      return layout;
    },
    /** The chat opened or closed. It keeps its place until it has shrunk. */
    opened() {
      if (!isFloating() && !layout?.startsWith("pin-")) {
        return;
      }
      cancelAlign?.();
      if (isOpen()) {
        const element = box();
        if (element && isAfloat()) {
          detachCard(element);
        }
        align();
      } else {
        cancelAlign = later(signal, 400, align);
      }
    },
    /** The chat has its real size now. */
    resized() {
      const element = box();
      if (
        element &&
        isAfloat() &&
        !hasPlace &&
        !isExpanded(element) &&
        !readPosition("left")
      ) {
        placeCard(element);
      }
    },
    /** Take the layout that the visitor chose earlier. */
    restore() {
      const saved = readChatCookie(chatCookies.layout);
      if (saved === floating || sides.has(saved)) {
        layout = permitted(saved);
      }
    },
    setLayout(name: string | undefined) {
      const next = permitted(name);
      if (next) {
        layout = next;
        from = undefined;
        saveChatCookie(chatCookies.layout, next, lifetimes.halfHour);
        align();
      }
    },
    unexpand() {
      if (isAfloat()) {
        align();
      }
    },
  };
};
/** The kind of launcher that opens a card. */
export const isSpotlightLauncher = (answer: Fields) =>
  textOf(fieldsOf(answer.message).launcherType) === "SPOTLIGHT";
