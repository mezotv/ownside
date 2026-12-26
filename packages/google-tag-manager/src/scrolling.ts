import { later } from "@ownside/core/client";

import { sharedListener } from "./listener.js";
import { givenText, isTrue } from "./values.js";
import type { LayerRecord } from "./values.js";

const delay = 50;
interface Threshold {
  direction: "horizontal" | "vertical";
  unit: "percent" | "pixels";
  value: number;
}
const order = ["horizontal pixels", "horizontal percent", "vertical pixels"];
const rankOf = ({ direction, unit }: Threshold) => {
  const rank = order.indexOf(`${direction} ${unit}`);
  return rank === -1 ? order.length : rank;
};

const readThresholds = (settings: LayerRecord) =>
  (["horizontal", "vertical"] as const).flatMap((direction) => {
    if (!isTrue(settings[`${direction}ThresholdOn`])) {
      return [];
    }
    const isPercent = settings[`${direction}ThresholdUnits`] !== "PIXELS";
    const list = givenText(
      settings[`${direction}Thresholds${isPercent ? "Percent" : "Pixels"}`]
    );
    return list
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value !== "" && Number.isFinite(Number(value)))
      .map(
        (value) =>
          ({
            direction,
            unit: isPercent ? "percent" : "pixels",
            value: Number(value),
          }) as const
      );
  });

interface Depths {
  trigger: string;
  /** The depths that the visitor has not reached yet. */
  waiting: Threshold[];
}
const readDepths = (trigger: string, settings: LayerRecord): Depths => ({
  trigger,
  waiting: readThresholds(settings),
});

/** Report each depth once. Triggers that want the same depth share one message. */
export const listenForScrolling = sharedListener(
  readDepths,
  ({ push, signal }, wanted, share) => {
    const furthest = { horizontal: 0, vertical: 0 };
    let attached: AbortController | undefined;
    let isPending = false;
    /** Take out the depths that count as reached, with the triggers for each. */
    const takeReached = (isReached: (threshold: Threshold) => boolean) => {
      const reached = new Map<string, Threshold & { triggers: string[] }>();
      for (const depths of wanted) {
        const { trigger, waiting } = depths;
        for (const threshold of waiting.filter(isReached)) {
          const { direction, unit, value } = threshold;
          const key = `${direction} ${unit} ${value}`;
          const known = reached.get(key) ?? { ...threshold, triggers: [] };
          reached.set(key, known);
          known.triggers.push(trigger);
        }
        depths.waiting = waiting.filter((threshold) => !isReached(threshold));
      }
      return [...reached.values()].toSorted(
        (left, right) =>
          rankOf(left) - rankOf(right) || left.value - right.value
      );
    };
    const isWaiting = () => wanted.some(({ waiting }) => waiting.length > 0);
    const measure = () => {
      isPending = false;
      const element = document.scrollingElement;
      if (!element) {
        return;
      }
      const { scrollHeight, scrollLeft, scrollTop, scrollWidth } = element;
      const { innerHeight, innerWidth } = window;
      furthest.horizontal = Math.max(
        furthest.horizontal,
        scrollLeft + innerWidth
      );
      furthest.vertical = Math.max(furthest.vertical, scrollTop + innerHeight);
      const reached = takeReached(({ direction, unit, value }) => {
        const size = direction === "horizontal" ? scrollWidth : scrollHeight;
        const depth = furthest[direction];
        return (unit === "pixels" ? depth : (depth / size) * 100) >= value;
      });
      if (!isWaiting()) {
        attached?.abort();
        attached = undefined;
      }
      for (const { direction, triggers, unit, value } of reached) {
        push({
          event: "gtm.scrollDepth",
          "gtm.scrollDirection": direction,
          "gtm.scrollThreshold": value,
          "gtm.scrollUnits": unit,
          "gtm.triggers": triggers.join(","),
        });
      }
    };
    const schedule = (wait: number) => {
      if (!isPending) {
        isPending = true;
        later(signal, wait, measure);
      }
    };
    const measureSoon = () => schedule(delay);
    const attach = () => {
      attached = new AbortController();
      const active = AbortSignal.any([signal, attached.signal]);
      if ("onscrollend" in window) {
        window.addEventListener("scrollend", measure, { signal: active });
        window.addEventListener("resize", measure, { signal: active });
        return;
      }
      // SAFETY: The check above narrows the type of the window too far.
      const page = window as EventTarget;
      page.addEventListener("scroll", measureSoon, {
        passive: true,
        signal: active,
      });
      page.addEventListener("resize", measureSoon, { signal: active });
    };
    const begin = () => {
      if (!isWaiting()) {
        return;
      }
      if (!attached) {
        attach();
      }
      schedule(0);
    };
    share.joined = begin;
    begin();
  }
);
