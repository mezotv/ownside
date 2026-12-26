import { eventNode, isElement, parentElement } from "./dom.js";
import { noop } from "./observer.js";
import type { Observer } from "./observer.js";
import { observePointerEvents } from "./pointer-events.js";
import {
  IncrementalSource,
  MouseInteraction,
  PointerKind,
} from "./protocol.js";
import type {
  MouseInteractionName,
  MoveData,
  PointerPosition,
} from "./protocol.js";

export interface PointerSampling {
  /** Minimum interval between positions in ms, or false to skip movement. */
  mousemove?: boolean | number;
  /** How often collected positions are emitted, in ms. */
  mousemoveCallback?: number;
  /**
   * Take presses from pointer events, with their exact positions, and emit the first
   * position of a movement at once, as rrweb 2 does. Defaults to false.
   */
  pointerEvents?: boolean;
  /** Choose which interactions to record. */
  mouseInteraction?: boolean | Partial<Record<MouseInteractionName, boolean>>;
}

const interactions = [
  ["mousedown", "MouseDown"],
  ["mouseup", "MouseUp"],
  ["click", "Click"],
  ["contextmenu", "ContextMenu"],
  ["dblclick", "DblClick"],
  ["focus", "Focus"],
  ["blur", "Blur"],
  ["touchstart", "TouchStart"],
  ["touchend", "TouchEnd"],
  ["touchcancel", "TouchCancel"],
] as const;

const point = (event: Event) => {
  if ("changedTouches" in event) {
    // SAFETY: Only TouchEvent exposes changedTouches.
    return (event as TouchEvent).changedTouches[0];
  }
  // SAFETY: Callers pass mouse, drag or touch events only.
  return event as MouseEvent;
};

const pointerKind = (type: string) => {
  if (type === "touch") {
    return PointerKind.Touch;
  }
  return type === "pen" ? PointerKind.Pen : PointerKind.Mouse;
};

const movement = (type: string): MoveData["source"] => {
  if (type === "touchmove") {
    return IncrementalSource.TouchMove;
  }
  return type === "drag" ? IncrementalSource.Drag : IncrementalSource.MouseMove;
};

export const observeMovement = (
  target: Document,
  observer: Observer,
  sampling: PointerSampling
) => {
  if (sampling.mousemove === false) {
    return noop;
  }
  const interval =
    sampling.mousemove === true || sampling.mousemove === undefined
      ? 50
      : sampling.mousemove;
  let positions: PointerPosition[] = [];
  let source: MoveData["source"] = IncrementalSource.MouseMove;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  const wait = sampling.mousemoveCallback ?? 500;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (positions.length) {
      const now = Date.now();
      observer.emit({
        positions: positions.map((position) => ({
          ...position,
          timeOffset: position.timeOffset - now,
        })),
        source,
      });
      positions = [];
      if (sampling.pointerEvents) {
        timer = setTimeout(observer.guard(flush), wait);
      }
    }
  };
  const move = observer.guard((event: Event) => {
    const now = Date.now();
    const node = eventNode(event);
    const position = point(event);
    if (now - last < interval || !node || !position) {
      return;
    }
    if (node.ownerDocument !== document && observer.privacy.blockedTree(node)) {
      return;
    }
    const kind = movement(event.type);
    if (kind !== source) {
      flush();
      source = kind;
    }
    last = now;
    positions.push({
      id: observer.mirror.id(node),
      timeOffset: now,
      x: position.clientX,
      y: position.clientY,
    });
    if (timer === undefined && sampling.pointerEvents) {
      flush();
    }
    timer ??= setTimeout(observer.guard(flush), wait);
  });
  const stop = observer.listen(
    target,
    ["mousemove", "touchmove", "drag"],
    move
  );
  return () => {
    clearTimeout(timer);
    stop();
  };
};

export const observeInteractions = (
  target: Document,
  observer: Observer,
  { mouseInteraction = true, pointerEvents = false }: PointerSampling
) => {
  if (!mouseInteraction) {
    return noop;
  }
  if (pointerEvents) {
    return observePointerEvents(target, observer, mouseInteraction);
  }
  const names = new Map(
    interactions.filter(
      ([, name]) =>
        mouseInteraction === true || mouseInteraction[name] !== false
    )
  );
  let pointer: (typeof PointerKind)[keyof typeof PointerKind] | undefined;
  const track = (event: Event) => {
    // SAFETY: This listener is registered for pointer events only.
    pointer = pointerKind((event as PointerEvent).pointerType);
  };
  const interact = observer.guard((event: Event) => {
    const name = interactions.find(([type]) => type === event.type)?.[1];
    const node = eventNode(event);
    if (!name || !node || observer.privacy.blockedTree(node)) {
      return;
    }
    // Browsers synthesize mouse presses after a touch has been recorded.
    if (
      pointer === PointerKind.Touch &&
      (name === "MouseDown" || name === "MouseUp")
    ) {
      return;
    }
    const id = observer.mirror.id(node);
    if (id === -1) {
      return;
    }
    const base = {
      id,
      source: IncrementalSource.MouseInteraction,
      type: MouseInteraction[name],
    };
    const position =
      name === "Focus" || name === "Blur" ? undefined : point(event);
    if (!position) {
      observer.emit(base);
      return;
    }
    const data = { ...base, x: position.clientX, y: position.clientY };
    observer.emit(
      pointer === undefined ? data : { ...data, pointerType: pointer }
    );
  });
  const stops = [
    observer.listen(target, ["pointerdown", "pointerup"], track),
    observer.listen(target, [...names.keys()], interact),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};

/** Find the element a user acted on, including inside shadow trees. */
export const actedElement = (event: Event) => {
  const node = eventNode(event);
  if (!node) {
    return null;
  }
  return isElement(node) ? node : parentElement(node);
};
