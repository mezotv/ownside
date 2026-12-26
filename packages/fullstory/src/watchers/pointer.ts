import { later } from "@ownside/core/client";
import { eventNode, isElement } from "@ownside/replay/dom";

import { afterCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { isTrusted, onInput, readLater, targetId } from "./targets.js";

const mouse = new Map<string, number>([
  ["mousedown", kinds.mouseDown],
  ["mousemove", kinds.mouseMove],
  ["mouseup", kinds.mouseUp],
]);
const touch = new Map<string, number>([
  ["touchcancel", kinds.touchCancel],
  ["touchend", kinds.touchEnd],
  ["touchmove", kinds.touchMove],
  ["touchstart", kinds.touchStart],
]);

const rectangleOf = (node: Node | undefined) => {
  if (!node || !isElement(node)) {
    return [0, 0, 0, 0];
  }
  const { height, left, top, width } = node.getBoundingClientRect();
  return [left, top, width, height];
};

const describeClick = (
  scope: Scope,
  node: Node | undefined,
  { clientX, clientY }: { clientX: number; clientY: number }
) => {
  const start = [scope.tree.id(node), clientX, clientY];
  const rectangle = readLater(scope, () => rectangleOf(node));
  return { resolve: () => [...start, ...rectangle()], start };
};

/** The account asked for the clicks on some elements in any case. */
const recordKeptClick = ({ record, tree }: Scope, node: Node | undefined) => {
  const known = tree.get(node);
  if (known?.block?.keep) {
    record(kinds.keptClick, [known.id]);
  }
};

export const watchPointer: CreateWatcher = (scope) => {
  const { record, tree, view } = scope;
  onInput(scope, [...mouse.keys()], (event) => {
    // SAFETY: Browsers send these types as mouse events.
    const { clientX, clientY } = event as MouseEvent;
    const id = targetId(scope, event);
    record(mouse.get(event.type) ?? 0, [clientX, clientY, ...(id ? [id] : [])]);
  });
  onInput(scope, [...touch.keys()], (event) => {
    // SAFETY: Browsers send these types as touch events.
    for (const finger of (event as TouchEvent).changedTouches) {
      record(touch.get(event.type) ?? 0, [
        finger.identifier,
        finger.clientX,
        finger.clientY,
      ]);
    }
  });
  onInput(scope, ["click"], (event) => {
    const node = eventNode(event);
    // SAFETY: Browsers send clicks as mouse events.
    const { resolve, start } = describeClick(scope, node, event as MouseEvent);
    recordKeptClick(scope, node);
    record(kinds.click, start, resolve);
  });
  onInput(scope, ["dblclick"], (event) =>
    record(kinds.doubleClick, [targetId(scope, event)])
  );
  for (const [type, kind] of [
    ["mouseenter", kinds.mouseEnter],
    ["mouseleave", kinds.mouseLeave],
  ] as const) {
    scope.listen(view.document, [type], (event) => {
      if (event.target === view.document && isTrusted(event)) {
        // SAFETY: Browsers send these types as mouse events.
        const { clientX, clientY } = event as MouseEvent;
        record(kind, [tree.id(view.document), clientX, clientY]);
      }
    });
  }
};

const syntheticDelay = 55;
const cancelled = new Set(["touchend", "pointerdown", "pointerup"]);
const moving = new Set<number>([
  kinds.documentSize,
  kinds.scroll,
  kinds.size,
  kinds.viewport,
  kinds.visualOffset,
]);

const pointOf = (event: Event) => {
  if (event.type !== "touchend") {
    // SAFETY: The other types that this watcher uses name pointer events.
    const { clientX, clientY } = event as PointerEvent;
    return { clientX, clientY };
  }
  // SAFETY: The type names a touch event.
  const [finger] = (event as TouchEvent).changedTouches;
  return { clientX: finger?.clientX ?? 0, clientY: finger?.clientY ?? 0 };
};

/** Pages that cancel a touch get no click from the browser, but the visitor did tap. */
export const watchSyntheticClicks: CreateWatcher = (scope) => {
  const { intercept, record, signal, tree, view } = scope;
  let waiting: { cancel: () => void; target: Node | undefined } | undefined;
  const forget = () => {
    waiting?.cancel();
    waiting = undefined;
  };
  onInput(scope, ["click"], (event) => {
    if (waiting?.target === eventNode(event)) {
      forget();
    }
  });
  intercept(({ FId, Kind }) => {
    if (!FId && moving.has(Kind)) {
      forget();
    }
  });
  afterCall(scope, view.Event.prototype, "preventDefault", (event) => {
    if (waiting || !cancelled.has(event.type)) {
      return;
    }
    const target = eventNode(event);
    const { type } = event;
    const point = pointOf(event);
    const cancel = later(signal, syntheticDelay, () => {
      waiting = undefined;
      if (tree.id(target)) {
        const { resolve, start } = describeClick(scope, target, point);
        recordKeptClick(scope, target);
        record(kinds.syntheticClick, [type, ...start], () => [
          type,
          ...resolve(),
        ]);
      }
    });
    waiting = { cancel, target };
  });
};
