import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import { isDocument, isShadowRoot } from "@ownside/replay/dom";

import { isElement } from "./dom.js";
import { listen } from "./listen.js";
import type { Mirror } from "./mirror.js";
import { nodePath } from "./selectors.js";
import type { PathStep } from "./selectors.js";
import type { Sink } from "./sink.js";

const interval = 100;

export interface ScrollPosition {
  nodePath: PathStep[];
  top: number;
}
interface ScrollOptions {
  mirror: Mirror;
  onScroll: (position: ScrollPosition) => void;
  signal: AbortSignal;
  sink: Sink;
}
const positionOf = (node: Node) => {
  if (isDocument(node)) {
    const { clientLeft, clientTop, scrollLeft, scrollTop } =
      document.documentElement;
    return {
      left: (window.scrollX || scrollLeft) - clientLeft,
      top: (window.scrollY || scrollTop) - clientTop,
    };
  }
  return isElement(node)
    ? { left: memberOf(node, "scrollLeft"), top: memberOf(node, "scrollTop") }
    : undefined;
};

/** Record scroll positions, at most ten per second. */
export const createScroll = ({
  mirror,
  onScroll,
  signal,
  sink,
}: ScrollOptions) => {
  let isWaiting = false;
  let latest: Node | undefined;
  const record = (node: Node) => {
    const nodeId = mirror.idOf(node);
    if (!nodeId) {
      return;
    }
    const position = positionOf(node);
    if (position) {
      onScroll({ nodePath: nodePath(node), top: position.top });
    }
    sink.add("browser.ScrollEvent", () => ({ nodeId, ...position }));
  };
  const note = (node: Node) => {
    if (isWaiting) {
      latest = node;
      return;
    }
    isWaiting = true;
    record(node);
    later(signal, interval, () => {
      isWaiting = false;
      if (latest) {
        const next = latest;
        latest = undefined;
        note(next);
      }
    });
  };
  const follow = (root: Document | ShadowRoot) => {
    if (!isShadowRoot(root)) {
      note(root);
    }
    listen(root, "scroll", signal, ({ target }) => {
      // SAFETY: Only nodes dispatch scroll events to a document or shadow root.
      note(target as Node);
    });
  };
  return {
    follow,
    note,
    start: () => follow(document),
  };
};
