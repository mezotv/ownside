import type { Fields } from "@ownside/core/values";
import { isDocument, isElement, isTag } from "@ownside/replay/dom";

import { debounce } from "./batch.js";
import type { Debounced } from "./batch.js";
import {
  addressOf,
  describeElement,
  eventElement,
  fingerprint,
} from "./describe.js";
import type { Root } from "./describe.js";
import { createHover } from "./hover.js";
import { createPath } from "./moves.js";
import { isSensitive, scramble } from "./privacy.js";
import { observeRules } from "./rules.js";
import type { SheetOwners } from "./rules.js";
import { pageSize, viewportSize } from "./viewport.js";

export type Group = "clicks" | "forms" | "moves" | "others" | "scrolls";
/** One recorded action of the visitor. */
export interface Interaction {
  event: Event | { type: string } | undefined;
  /** Undefined when only an event is made of the action. */
  group: Group | undefined;
  name: string;
  payload: Fields;
  target: Element | undefined;
  type: string;
}
interface Definition {
  group: Group | undefined;
  /** The letter that names the action in recordings. */
  letter: string;
  read: (event: Event) => Fields | null | undefined;
}

const restDelay = 50;
const longestRest = 250;

/** Describe typed text by the lengths of its words and gaps, such as c5-s2-c3. */
const textLengths = (value: string) =>
  [...value.matchAll(/(?<word>\S+)|(?<lines>\n+)|\t+|\r+|[^\S\n\r\t]+/gu)]
    .flatMap(({ 0: part, groups }) => {
      if (groups?.word) {
        return [`c${part.length}`];
      }
      if (groups?.lines) {
        return [`n${part.length}`];
      }
      return part.length > 1 ? [`s${part.length}`] : [];
    })
    .join("-");
/** What a changed field shows. Typed text is only described. */
export const inputState = (element: Element, scrambled: boolean): Fields => {
  if (isTag(element, "select")) {
    const { value } = element;
    return { v: isSensitive(element, scrambled) ? scramble(value) : value };
  }
  if (isTag(element, "input")) {
    return ["checkbox", "radio"].includes(element.type)
      ? { ch: element.checked }
      : { ev: textLengths(element.value) };
  }
  return { ev: isTag(element, "textarea") ? textLengths(element.value) : "" };
};
const pointOf = (event: Event) => {
  if ("changedTouches" in event) {
    // SAFETY: Only touch events carry a list of changed touches.
    const [touch] = (event as TouchEvent).changedTouches;
    return { x: touch?.clientX, y: touch?.clientY };
  }
  return "pageX" in event && "pageY" in event
    ? { x: Number(event.pageX), y: Number(event.pageY) }
    : {};
};
const coordinates = (event: Event, element: Element) => {
  const { x: left, y: top } = pointOf(event);
  const box = element.getBoundingClientRect();
  // SAFETY: Clicks and pointer moves are mouse events.
  const { clientX, clientY } = event as MouseEvent;
  return {
    ...(left !== undefined && { x: Math.ceil(left) }),
    ...(top !== undefined && { y: Math.ceil(top) }),
    rx: Math.ceil(clientX - box.left),
    ry: Math.ceil(clientY - box.top),
  };
};

export interface InteractionOptions {
  idOf: (node: Node) => number | undefined;
  /** An action without anything to record. It still shows that the visitor is there. */
  onEmpty: (name: string) => void;
  onInteraction: (interaction: Interaction) => void;
  /** Whether another observer already covers what happens inside this element. */
  isCovered: (element: Element) => boolean;
  recordingId: () => string;
  root: Root;
  /** Whether the site hides all text that no class shows. */
  scrambled: boolean;
  sheets: SheetOwners;
  signal: AbortSignal;
}

/** Observe what the visitor does in one document or shadow root. */
export const observeInteractions = ({
  idOf,
  isCovered,
  onEmpty,
  onInteraction,
  recordingId,
  root,
  scrambled,
  sheets,
  signal,
}: InteractionOptions) => {
  const page = isDocument(root) ? root : undefined;
  const view = page?.defaultView;
  const hovering = createHover(root, idOf, scrambled);
  const path = createPath();
  let restingMove: Fields | undefined;
  let reportedMove: Fields | undefined;

  const found = (element: Element) => {
    const selector = fingerprint(element, root, scrambled);
    return selector ? { f: selector } : {};
  };
  const located = (element: Element) => {
    const id = idOf(element);
    return { ...found(element), ...(id !== undefined && { ni: id }) };
  };
  const readFocus = (event: Event) => {
    const element = eventElement(event);
    if (!element || !("value" in element)) {
      return;
    }
    const where = located(element);
    return Object.keys(where).length > 0 ? where : undefined;
  };
  const readMove = (event: Event): Fields | undefined => {
    const element = eventElement(event);
    return element && { c: coordinates(event, element), ...found(element) };
  };
  const rest = debounce(
    (event: Event) => {
      restingMove = readMove(event);
    },
    restDelay,
    longestRest
  );

  const definitions = new Map<string, Definition>(
    Object.entries<Definition>({
      blur: { group: "forms", letter: "b", read: readFocus },
      click: {
        group: undefined,
        letter: "c",
        read(event) {
          const element = eventElement(event, true);
          return (
            element && {
              c: coordinates(event, element),
              e: describeElement(element, scrambled),
              f: fingerprint(element, root, scrambled),
              href: addressOf(element, scrambled),
              rid: recordingId(),
            }
          );
        },
      },
      focus: { group: "forms", letter: "f", read: readFocus },
      input: {
        group: "forms",
        letter: "i",
        read(event) {
          const element = eventElement(event);
          if (!element) {
            return;
          }
          const where = located(element);
          return Object.keys(where).length > 0
            ? { ...where, ...inputState(element, scrambled) }
            : undefined;
        },
      },
      mousemove: {
        group: "moves",
        letter: "m",
        read(event) {
          const { x: left = 0, y: top = 0 } = pointOf(event);
          if (path.turnsAt({ x: left, y: top })) {
            rest.cancel();
            return readMove(event);
          }
          rest.call(event);
          // A resting position is reported together with the next move.
          if (restingMove === reportedMove) {
            return;
          }
          reportedMove = restingMove;
          return restingMove;
        },
      },
      mouseout: {
        group: "others",
        letter: "h",
        // SAFETY: The mouseout listener only receives mouse events.
        read: (event) => hovering.onOut(event as MouseEvent),
      },
      mouseover: {
        group: "others",
        letter: "h",
        // SAFETY: The mouseover listener only receives mouse events.
        read: (event) => hovering.onOver(event as MouseEvent),
      },
      scroll: {
        group: "scrolls",
        letter: "s",
        read(event) {
          const element = eventElement(event);
          if (!element) {
            return;
          }
          const isPage =
            element === page?.documentElement || element === page?.body;
          const scrolled = isPage
            ? (page?.scrollingElement ?? element)
            : element;
          const id = idOf(scrolled);
          return {
            sl: scrolled.scrollLeft,
            st: scrolled.scrollTop,
            ...found(element),
            ...(id !== undefined && { ni: id }),
          };
        },
      },
      submit: {
        group: "forms",
        letter: "su",
        read(event) {
          const element = eventElement(event);
          return (
            element && {
              e: describeElement(element, scrambled),
              f: fingerprint(element, root, scrambled),
            }
          );
        },
      },
    })
  );

  /** Events from a recorded shadow root belong to the observer of that root. */
  const isInner = (event: Event) => {
    const [start] = event.composedPath();
    if (!page || !start || !("nodeType" in start)) {
      return false;
    }
    // SAFETY: Only nodes have a node type.
    const origin = (start as Node).getRootNode();
    const { target } = event;
    return (
      (origin !== root && "host" in origin) ||
      (target !== null &&
        "nodeType" in target &&
        // SAFETY: Only nodes have a node type.
        isElement(target as Node) &&
        // SAFETY: The check before this one found an element.
        isCovered(target as Element))
    );
  };
  const handle = (name: string, event: Event) => {
    const definition = definitions.get(name);
    if (!definition || signal.aborted) {
      return;
    }
    const payload = definition.read(event);
    if (payload) {
      onInteraction({
        event,
        group: definition.group,
        name,
        payload,
        target: eventElement(event),
        type: definition.letter,
      });
    } else {
      onEmpty(name);
    }
  };
  const options = { capture: true, passive: true, signal };
  const scrolls = new WeakMap<EventTarget, Debounced<[Event]>>();
  const pending = new Set<() => void>();
  for (const name of definitions.keys()) {
    root.addEventListener(
      name,
      (event) => {
        if (isInner(event)) {
          return;
        }
        if (name !== "scroll") {
          handle(name, event);
          return;
        }
        const target = event.target ?? root;
        const known = scrolls.get(target);
        const settled =
          known ?? debounce((latest: Event) => handle(name, latest), restDelay);
        if (!known) {
          scrolls.set(target, settled);
          pending.add(settled.cancel);
        }
        settled.call(event);
      },
      options
    );
  }
  const emitOther = (name: string, letter: string, payload: Fields) => {
    if (!signal.aborted) {
      onInteraction({
        event: undefined,
        group: "others",
        name,
        payload,
        target: undefined,
        type: letter,
      });
    }
  };
  if (view) {
    const resized = debounce((event: Event) => {
      onInteraction({
        event,
        group: "others",
        name: "resize",
        payload: { browser: pageSize(), viewport: viewportSize() },
        target: undefined,
        type: "resize",
      });
    }, restDelay);
    pending.add(resized.cancel);
    view.addEventListener("resize", resized.call, options);
    observeRules(signal, view, { emit: emitOther, idOf, sheets });
  }
  signal.addEventListener(
    "abort",
    () => {
      rest.cancel();
      for (const cancel of pending) {
        cancel();
      }
    },
    { once: true }
  );
};
