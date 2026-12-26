import { eventNode } from "./dom.js";
import type { Observer } from "./observer.js";
import {
  IncrementalSource,
  MouseInteraction,
  PointerKind,
} from "./protocol.js";
import type { MouseInteractionName } from "./protocol.js";

const names = new Map<string, MouseInteractionName>([
  ["pointerdown", "MouseDown"],
  ["pointerup", "MouseUp"],
  ["click", "Click"],
  ["contextmenu", "ContextMenu"],
  ["dblclick", "DblClick"],
  ["focus", "Focus"],
  ["blur", "Blur"],
  ["touchcancel", "TouchCancel"],
]);
const touches: Partial<Record<MouseInteractionName, MouseInteractionName>> = {
  MouseDown: "TouchStart",
  MouseUp: "TouchEnd",
};
const kinds = new Map<string, (typeof PointerKind)[keyof typeof PointerKind]>([
  ["mouse", PointerKind.Mouse],
  ["pen", PointerKind.Pen],
  ["touch", PointerKind.Touch],
]);

/** Focus events have no position. */
const pointOf = (event: Event) => {
  if ("changedTouches" in event) {
    // SAFETY: Only TouchEvent exposes changedTouches.
    return (event as TouchEvent).changedTouches[0];
  }
  // SAFETY: Only mouse events have clientX. A frame has event classes of its own.
  return "clientX" in event ? (event as MouseEvent) : undefined;
};
const kindOf = (event: Event) => {
  if ("changedTouches" in event) {
    return PointerKind.Touch;
  }
  // SAFETY: Only pointer events have pointerType.
  return "pointerType" in event
    ? kinds.get((event as PointerEvent).pointerType)
    : undefined;
};

/** Record presses from pointer events, which keep fractions of a pixel. */
export const observePointerEvents = (
  target: Document,
  observer: Observer,
  chosen: true | Partial<Record<MouseInteractionName, boolean>>
) => {
  let last: ReturnType<typeof kindOf>;
  const interact = observer.guard((event: Event) => {
    const name = names.get(event.type);
    const node = eventNode(event);
    if (!name || !node || observer.privacy.blockedTree(node)) {
      return;
    }
    const kind = kindOf(event);
    const touched = kind === PointerKind.Touch ? touches[name] : undefined;
    const id = observer.mirror.id(node);
    let pointerType = kind;
    if (kind !== undefined) {
      last = kind;
      // The type of these interactions already names the pointer.
      if (
        (kind === PointerKind.Touch && (touched || name === "TouchCancel")) ||
        (kind === PointerKind.Mouse && name in touches)
      ) {
        pointerType = undefined;
      }
    } else if (name === "Click") {
      pointerType = last;
      last = undefined;
    }
    if (id === -1) {
      return;
    }
    const base = {
      id,
      source: IncrementalSource.MouseInteraction,
      type: MouseInteraction[touched ?? name],
    };
    const position = pointOf(event);
    const data = position
      ? { ...base, x: position.clientX, y: position.clientY }
      : base;
    observer.emit(pointerType === undefined ? data : { ...data, pointerType });
  });
  const types = [...names]
    .filter(([, name]) => chosen === true || chosen[name] !== false)
    .map(([type]) => type);
  return observer.listen(target, types, interact);
};
