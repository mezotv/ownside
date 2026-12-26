import { throttle } from "@ownside/replay/patch";

import { Dimension, Kind } from "./codes.js";
import { createTimer, listen } from "./context.js";
import type { Context } from "./context.js";
import { frameOf, isDocument, isElement } from "./nodes.js";
import type { Targets } from "./targets.js";

interface Position {
  bottom: Node | null;
  target: Node;
  time: number;
  top: Node | null;
  trust: 0 | 1;
  x: number;
  y: number;
}
const pause = 500;
const scrollInterval = 25;

const nodeAt = (x: number, y: number): Node | null => {
  const node =
    "caretPositionFromPoint" in document
      ? document.caretPositionFromPoint(x, y)?.offsetNode
      : null;
  const found = node ?? document.elementFromPoint(x, y);
  return found?.nodeType === Node.TEXT_NODE ? found.parentNode : found;
};

/** Record scrolling, window size and whether the page is visible and focused. */
export const recordViewport = (
  context: Context,
  targets: Targets,
  onUnload: () => void
) => {
  const { baseline, clock, emit, scheduler, signal, tally } = context;
  const scrollTimer = createTimer(signal);
  const resizeTimer = createTimer(signal);
  let positions: Position[] = [];
  let start: Pick<Position, "bottom" | "top"> | undefined;

  const sendSize = () => {
    const { clientHeight, clientWidth } = document.documentElement;
    const width = Math.min(clientWidth, window.innerWidth);
    const height = Math.min(clientHeight, window.innerHeight);
    baseline.update(Kind.Resize, width, height, clock());
    emit([clock(), Kind.Resize, width, height]);
  };
  const sendVisibility = () => {
    const visible = document.visibilityState === "visible" ? 1 : 0;
    const time = clock();
    emit([time, Kind.Visibility, visible]);
    baseline.visible(visible, time);
  };
  const flush = () => {
    const ready = positions;
    positions = [];
    start = undefined;
    for (const { bottom, target, time, top, trust, x, y } of ready) {
      const { id } = targets.describe(target, Kind.Scroll);
      const first = targets.describe(top, Kind.Scroll).hash;
      const last = targets.describe(bottom, Kind.Scroll).hash;
      if (id > 0) {
        emit([time, Kind.Scroll, id, x, y, first, last, trust]);
        baseline.update(Kind.Scroll, x, y, time);
      }
    }
  };
  const measure = (event?: Event) => {
    const page = document.documentElement;
    let target: Node = event ? targets.of(event) : page;
    let view: Window = window;
    const owner = target.ownerDocument;
    if (owner && target === owner.documentElement) {
      view = frameOf(owner)?.contentWindow ?? window;
      target = owner.documentElement;
    }
    if (!isElement(target)) {
      return;
    }
    const whole = target === owner?.documentElement;
    const x = Math.round(whole ? view.scrollX : target.scrollLeft);
    const y = Math.round(whole ? view.scrollY : target.scrollTop);
    const { innerHeight: height, innerWidth: width } = window;
    // Clarity probes a third across, near the top and bottom of the screen.
    const inset = (width > height ? 0.15 : 0.2) * height;
    const top = nodeAt(width / 3, inset);
    const bottom = nodeAt(width / 3, height - inset);
    if (!event && x === 0 && y === 0) {
      start = { bottom, top };
      return;
    }
    const time = clock(event);
    const earlier = positions.at(-2);
    if (
      earlier &&
      (earlier.x - x) ** 2 + (earlier.y - y) ** 2 < 400 &&
      time - earlier.time < 50
    ) {
      positions.pop();
    }
    const trust = event?.isTrusted ? 1 : 0;
    positions.push({ bottom, target, time, top, trust, x, y });
    scrollTimer.set(pause, () => scheduler.soon(flush));
  };
  const scroll = throttle(measure, scrollInterval);
  const resize = throttle(
    () => resizeTimer.set(pause, () => scheduler.soon(sendSize)),
    pause
  );
  signal.addEventListener("abort", () => {
    scroll.cancel();
    resize.cancel();
  });

  return {
    /** Report which elements the page opens on. */
    describeStart() {
      for (const [dimension, node] of [
        [Dimension.FirstTop, start?.top],
        [Dimension.FirstBottom, start?.bottom],
      ] as const) {
        if (node) {
          tally.label(dimension, targets.describe(node, 0).hash);
        }
      }
    },
    observe(root: Document | ShadowRoot, until: AbortSignal) {
      const frame = isDocument(root) ? frameOf(root) : undefined;
      const target =
        root === document ? window : (frame?.contentWindow ?? root);
      listen(context, target, "scroll", scroll.call, { capture: true, until });
    },
    start() {
      listen(context, window, "resize", resize.call);
      sendSize();
      listen(context, document, "visibilitychange", sendVisibility);
      sendVisibility();
      listen(context, window, "focus", () =>
        emit([clock(), Kind.Focus, 1], false)
      );
      listen(context, window, "blur", () =>
        emit([clock(), Kind.Focus, 0], false)
      );
      measure();
      listen(context, window, "pagehide", (event) => {
        emit([clock(event), Kind.Unload, event.type, event.persisted ? 1 : 0]);
        onUnload();
      });
    },
  };
};
