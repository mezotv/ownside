import { later } from "./client.js";

export interface ScrollThresholds {
  unit: "percent" | "pixels";
  values: readonly number[];
}
export interface ScrollDepth {
  direction: "horizontal" | "vertical";
  threshold: number;
  unit: ScrollThresholds["unit"];
}
export interface ScrollOptions {
  horizontal?: ScrollThresholds;
  vertical?: ScrollThresholds;
}

const delay = 50;

/**
 * Report each threshold once, when the far edge of the viewport first reaches it.
 * A page that fits on the screen reaches all percentages at once.
 */
export const observeScrollDepth = (
  signal: AbortSignal,
  { horizontal, vertical }: ScrollOptions,
  listener: (depth: ScrollDepth) => void
) => {
  const settled = new AbortController();
  const active = AbortSignal.any([signal, settled.signal]);
  const waiting = new Map<ScrollDepth["direction"], Set<number>>([
    ["horizontal", new Set(horizontal?.values)],
    ["vertical", new Set(vertical?.values)],
  ]);
  const furthest = { horizontal: 0, vertical: 0 };
  const report = (
    direction: ScrollDepth["direction"],
    size: number,
    unit: ScrollThresholds["unit"] = "percent"
  ) => {
    const depth = furthest[direction];
    const reached = unit === "percent" ? (depth / size) * 100 : depth;
    const thresholds = waiting.get(direction) ?? new Set<number>();
    for (const threshold of thresholds) {
      if (reached >= threshold && !signal.aborted) {
        thresholds.delete(threshold);
        listener({ direction, threshold, unit });
      }
    }
  };
  const measure = () => {
    const element = document.scrollingElement;
    if (!element) {
      return;
    }
    const { scrollHeight, scrollLeft, scrollTop, scrollWidth } = element;
    furthest.horizontal = Math.max(
      furthest.horizontal,
      scrollLeft + window.innerWidth
    );
    furthest.vertical = Math.max(
      furthest.vertical,
      scrollTop + window.innerHeight
    );
    report("horizontal", scrollWidth, horizontal?.unit);
    report("vertical", scrollHeight, vertical?.unit);
    if ([...waiting.values()].every((thresholds) => thresholds.size === 0)) {
      settled.abort();
    }
  };
  let cancel: (() => void) | undefined;
  const run = () => {
    cancel = undefined;
    measure();
  };
  const schedule = () => {
    cancel ??= later(active, delay, run);
  };
  for (const type of ["scroll", "resize"]) {
    window.addEventListener(type, schedule, { passive: true, signal: active });
  }
  cancel = later(active, 0, run);
};
