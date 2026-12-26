import { later } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { ownerOf, parentElementOf } from "./elements.js";
import {
  isOwnContent,
  stopwatch,
  targetId,
  watchPage,
  whenInserted,
  whenRemoved,
  withFilters,
} from "./experience-find.js";
import type { PlaceOptions, Side } from "./experience-place.js";
import { placeBox } from "./experience-place.js";
import { applyStyles } from "./experience-tree.js";
import type { Trait, TraitContext } from "./experience-types.js";
import { selectorOf } from "./experience-types.js";
import { parentOf } from "./locate.js";

const glide = "top 200ms, left 200ms, right 200ms, bottom 200ms";
const tooltipRoot = "tooltip-root";
const checkInterval = 200;
const calm = 100;
const arrowSize = 15;
const holding = "data-appcues-placing";
const revealed = "appcues:overlay-revealed";

/** Run a task now, or when the overlay around an element becomes visible. */
export const whenRevealed = (target: Element, task: () => void) => {
  const waiting = target.closest(`[${holding}]`);
  if (waiting) {
    waiting.addEventListener(revealed, task, { once: true });
  } else {
    task();
  }
};

const placements = new Map<string, NonNullable<PlaceOptions["placement"]>>(
  Object.entries({
    bottom: { alignment: undefined, side: "bottom" },
    "bottom-left": { alignment: "start", side: "bottom" },
    "bottom-right": { alignment: "end", side: "bottom" },
    center: { alignment: "start", side: "top" },
    left: { alignment: undefined, side: "left" },
    "left-bottom": { alignment: "end", side: "left" },
    "left-top": { alignment: "start", side: "left" },
    right: { alignment: undefined, side: "right" },
    "right-bottom": { alignment: "end", side: "right" },
    "right-top": { alignment: "start", side: "right" },
    top: { alignment: undefined, side: "top" },
    "top-left": { alignment: "start", side: "top" },
    "top-right": { alignment: "end", side: "top" },
  } satisfies Record<string, NonNullable<PlaceOptions["placement"]>>)
);
const arrowLooks: Record<Side, { edge: Side; shade: number; turn: number }> = {
  bottom: { edge: "top", shade: 7, turn: 225 },
  left: { edge: "right", shade: 40, turn: -45 },
  right: { edge: "left", shade: 7, turn: 135 },
  top: { edge: "bottom", shade: 40, turn: 45 },
};
const corners: Record<Side, [string, string]> = {
  bottom: ["top-left", "top-right"],
  left: ["top-right", "bottom-right"],
  right: ["top-left", "bottom-left"],
  top: ["bottom-left", "bottom-right"],
};

const viewOf = (target: Element) => target.ownerDocument.defaultView ?? window;
const styleOf = (target: Element) => viewOf(target).getComputedStyle(target);
const isElsewhere = (target: Element) => target.ownerDocument !== document;
/** The place of an element in this window, also when it is inside frames. */
const boxOf = (target: Element) => {
  const { height, width, x, y } = target.getBoundingClientRect();
  const box = { height, width, x, y };
  let frame = viewOf(target).frameElement;
  while (frame && isElsewhere(target)) {
    const outer = frame.getBoundingClientRect();
    const { paddingLeft, paddingTop } = styleOf(frame);
    box.x +=
      outer.left +
      frame.clientLeft +
      (Number(paddingLeft.replace("px", "")) || 0);
    box.y +=
      outer.top + frame.clientTop + (Number(paddingTop.replace("px", "")) || 0);
    if (frame.ownerDocument === document) {
      break;
    }
    frame = viewOf(frame).frameElement;
  }
  return box;
};
const radiusOf = (target: Element, corner: string, along: "x" | "y") => {
  const [across = "", down = across] = getComputedStyle(target)
    .getPropertyValue(`border-${corner}-radius`)
    .trim()
    .split(/\s+/u);
  const text = along === "x" ? across : down;
  const { height, width } = target.getBoundingClientRect();
  const number = Number(text.replace(/px|%$/u, "")) || 0;
  return text.endsWith("%")
    ? (number / 100) * (along === "x" ? width : height)
    : number;
};

/** Whether the target scrolls with something other than the page. */
const isFixed = (start: Element | null): boolean => {
  let item = start;
  while (item && item !== document.body) {
    const { overflow, overflowX, overflowY, position } = styleOf(item);
    if (
      position === "fixed" ||
      position === "sticky" ||
      [overflow, overflowX, overflowY].some(
        (value) => value === "auto" || value === "hidden"
      )
    ) {
      return true;
    }
    item = parentOf(item);
  }
  return false;
};
const isPlaced = (position: string) =>
  ["absolute", "fixed", "relative", "sticky"].includes(position);
/** One layer above the target. */
const layerOf = (target: Element) => {
  let item: Element | null = target;
  let layer = "";
  let own = styleOf(target).zIndex;
  while (item) {
    const { position } = styleOf(item);
    const parent: Element | null = parentElementOf(item);
    const inFlex = parent
      ? /^(?:inline-)?flex$/u.test(styleOf(parent).display)
      : false;
    const counts = isPlaced(position) || inFlex;
    if (own !== "" && own !== "auto" && !counts) {
      own = "auto";
    }
    if (!layer || (own !== "" && own !== "auto" && counts)) {
      layer = own;
    }
    const page: Document = ownerOf(item);
    if (!parent || parent === page.body || parent === page.documentElement) {
      break;
    }
    item = parent;
    own = styleOf(parent).zIndex;
  }
  return /^\d+$/u.test(layer) ? String(Number(layer) + 1) : layer;
};
/** Tell whether scrolling has moved the target out of sight. */
const isScrolledAway = (target: Element) => {
  const { height, width, x, y } = target.getBoundingClientRect();
  const { clientHeight, clientWidth } = document.documentElement;
  const clip = { bottom: clientHeight, left: 0, right: clientWidth, top: 0 };
  let item = parentOf(target);
  let fixed = styleOf(target).position === "fixed";
  while (!fixed && item && item !== document.body) {
    const { display, overflow, position } = styleOf(item);
    if (
      /auto|scroll|hidden|clip/u.test(overflow) &&
      !["contents", "inline"].includes(display) &&
      item !== document.documentElement
    ) {
      const box = item.getBoundingClientRect();
      clip.left = Math.max(clip.left, box.left + item.clientLeft);
      clip.top = Math.max(clip.top, box.top + item.clientTop);
      clip.right = Math.min(
        clip.right,
        box.left + item.clientLeft + item.clientWidth
      );
      clip.bottom = Math.min(
        clip.bottom,
        box.top + item.clientTop + item.clientHeight
      );
    }
    fixed = position === "fixed";
    item = parentOf(item);
  }
  return (
    x >= clip.right ||
    x + width <= clip.left ||
    y >= clip.bottom ||
    y + height <= clip.top
  );
};
/** Turn a place in the window into styles for a positioned element. */
const fromWindow = (
  box: HTMLElement,
  x: number,
  y: number,
  strategy: string
) => {
  if (strategy === "fixed") {
    return { x, y };
  }
  const parent = box.offsetParent;
  if (
    !parent ||
    (parent === document.body && styleOf(parent).position === "static")
  ) {
    return { x: x + window.scrollX, y: y + window.scrollY };
  }
  const outer = parent.getBoundingClientRect();
  return {
    x: x - outer.left - parent.clientLeft + parent.scrollLeft,
    y: y - outer.top - parent.clientTop + parent.scrollTop,
  };
};

const arrowStyles = (
  name: string,
  at: { x?: number; y?: number },
  frame: DOMRect,
  size: number,
  inset: number
): Fields => {
  // SAFETY: The name of a place starts with its side.
  const side = name.split("-")[0] as Side;
  const { edge, shade, turn } = arrowLooks[side];
  const middle = (value: number | undefined, length: number) =>
    value === undefined || length <= 0
      ? ""
      : `calc(${Number((((value + size / 2) / length) * 100).toFixed(4))}% - ${size / 2}px)`;
  const base = {
    bottom: "",
    boxShadow: `1px 1px 1px hsl(0deg 0% 13% / ${shade}%)`,
    clipPath: "polygon(0% 100%, 100% 100%, 100% 0%)",
    left: middle(at.x, frame.width),
    right: "",
    top: middle(at.y, frame.height),
    transform: `rotate(${turn}deg)`,
  };
  return { ...base, [edge]: `${inset - size / 2}px` };
};

interface Settings {
  arrowId: string;
  distance: number;
  placement: string;
  rootId: string;
  skidding: number;
  target: Fields;
  usesLayer: boolean;
  usesPercent: boolean;
}
const readSettings = (config: Fields): Settings => ({
  arrowId: textOf(config.arrowId) ?? "arrow",
  distance: Number(config.distance ?? 0),
  placement: textOf(config.placement) ?? "auto",
  rootId: String(config.rootId),
  skidding: Number(config.skidding ?? 0),
  target: fieldsOf(config.target),
  usesLayer: config.shouldAutoCalculateZIndex !== false,
  usesPercent: config.placementUnit === "percentage",
});
interface PlaceState {
  isFirst: boolean;
  settles: boolean;
}
interface Relations {
  /** The target of the overlay that this one is attached to. */
  parentTarget: Fields | undefined;
  hidesAtFirst: boolean;
  followsVisibility: boolean;
  isLinked: boolean;
}
const readRelations = (
  context: TraitContext,
  { rootId, target }: Settings
): Relations => {
  const traits = listOf(context.step.getConfig().traits).map(fieldsOf);
  const overlays = traits
    .filter(({ type }) => type === "@appcues/overlay")
    .map(({ config }) => fieldsOf(config));
  const toggle = traits.find(({ type }) => type === "@appcues/toggle");
  const parent = overlays.find(
    (config) => config.rootId === selectorOf(target).slice(1)
  );
  const hasChild = overlays.some(
    ({ target: other }) => selectorOf(other) === `#${rootId}`
  );
  return {
    followsVisibility: parent !== undefined && !toggle,
    hidesAtFirst: fieldsOf(toggle?.config).startHidden !== false,
    isLinked: !toggle && (parent !== undefined || hasChild),
    parentTarget: parent ? fieldsOf(parent.target) : undefined,
  };
};

/** The visibility that the page itself gave to an element. */
const visibilityOf = (target: Element) =>
  // SAFETY: Only elements of HTML and SVG have a style, and both have this member.
  "style" in target ? (target as HTMLElement).style.visibility : "";
const partOf = ({ step }: TraitContext, id: string) => {
  const [found] = step.querySelector(`#${CSS.escape(id)}`);
  // SAFETY: Content of an experience only has HTML elements with these IDs.
  return found as HTMLElement | undefined;
};
const isAlong = (side: Side) => side === "top" || side === "bottom";
/** The room that the arrow leaves for rounded corners. */
const cornerGap = (box: HTMLElement, side: Side, length: number) => {
  const radius = Math.max(
    ...corners[side].map((corner) =>
      radiusOf(box, corner, isAlong(side) ? "x" : "y")
    )
  );
  return radius > 10 && length > 0
    ? Math.min(radius + arrowSize / 2, length / 2)
    : undefined;
};
const arrowBox = (arrow: HTMLElement): PlaceOptions["arrow"] => {
  const frame = arrow.offsetParent;
  return {
    height: arrow.offsetHeight,
    padding: 10,
    room: {
      height: frame?.clientHeight ?? 0,
      width: frame?.clientWidth ?? 0,
      x: 0,
      y: 0,
    },
    width: arrow.offsetWidth,
  };
};
/** Work out the place of the box in the window. */
const findPlace = (
  target: Element,
  box: HTMLElement,
  arrow: HTMLElement | undefined,
  settings: Settings
) => {
  const usesGap = Boolean(arrow) && settings.rootId === tooltipRoot;
  const insetOf = (side: Side, length: number) =>
    (usesGap ? cornerGap(box, side, length) : undefined) ?? 17.5;
  const offset: PlaceOptions["offset"] = (side, alignment) => {
    const { height, width } = target.getBoundingClientRect();
    const { distance, placement, skidding, usesPercent } = settings;
    const isSideways = /^(?:left|right)/u.test(placement);
    let away = distance;
    let along = skidding;
    if (usesPercent) {
      away = (distance * (isSideways ? width : height)) / 100;
      along = (skidding * (isSideways ? height : width)) / 100;
    }
    if (alignment && arrow) {
      const inset = insetOf(
        side,
        isAlong(side) ? box.offsetWidth : box.offsetHeight
      );
      along = alignment === "start" ? skidding - inset : skidding + inset;
    }
    return { along, away };
  };
  const { clientHeight, clientWidth } = document.documentElement;
  return placeBox(
    boxOf(target),
    { height: box.offsetHeight, width: box.offsetWidth },
    {
      arrow: arrow ? arrowBox(arrow) : undefined,
      clearance: usesGap
        ? (side, length) => cornerGap(box, side, length)
        : undefined,
      clip: { height: clientHeight, width: clientWidth, x: 0, y: 0 },
      offset,
      placement: placements.get(settings.placement),
      rightToLeft: getComputedStyle(box).direction === "rtl",
    }
  );
};
const outOfSight = { left: "0px", position: "fixed", top: "0px" };

/** Decides when a box can be seen: with its target, and once both linked parts have a place. */
const createVisibility = ({
  followsVisibility,
  isLinked,
  parentTarget,
}: Relations) => {
  let hiddenByScroll = false;
  let before: string | undefined;
  let wasTargetHidden = false;
  let isSettled = false;
  const held = {
    visibility: "hidden",
    ...(parentTarget ? outOfSight : null),
  };
  const follow = (box: HTMLElement, conceals: boolean, isHidden: boolean) => {
    if (conceals && box.style.visibility !== "hidden") {
      before = box.style.visibility;
      hiddenByScroll = true;
      return "hidden";
    }
    if (!conceals && hiddenByScroll) {
      hiddenByScroll = false;
      return before ?? "visible";
    }
    const isFree = isLinked && !conceals && !isHidden;
    return isFree && box.style.visibility === "hidden" ? "" : undefined;
  };
  return {
    held,
    get isSettled() {
      return isSettled;
    },
    /** The styles for the current state of the target, and whether the box appears now. */
    read(target: Element, box: HTMLElement, settles: boolean) {
      const own = visibilityOf(target);
      const isHidden = own === "hidden";
      const isAway = !isElsewhere(target) && isScrolledAway(target);
      const conceals = isAway || (followsVisibility && isHidden);
      wasTargetHidden ||= isHidden;
      const followed = follow(box, conceals, isHidden);
      let visibility = followed ?? (isHidden ? "hidden" : undefined);
      if (!isAway && !isHidden && own !== "" && wasTargetHidden) {
        visibility = "visible";
      }
      const settlesNow = !isSettled && settles && !conceals && !isHidden;
      isSettled ||= settlesNow;
      const appears = isLinked && settlesNow;
      if (appears) {
        visibility = "";
      }
      const styles: Fields =
        isLinked && !isSettled
          ? held
          : { ...(visibility === undefined ? null : { visibility }) };
      return { appears, styles };
    },
  };
};

/** Put the box beside its target. */
const createPlacer = (
  { updateStyle }: TraitContext,
  settings: Settings,
  relations: Relations
) => {
  const isTooltip = settings.rootId === tooltipRoot;
  const visibility = createVisibility(relations);
  return {
    /** Hide a linked overlay until both of its parts have a place. */
    hold(box: HTMLElement) {
      if (relations.isLinked && !visibility.isSettled) {
        box.setAttribute(holding, "");
        applyStyles(box, visibility.held);
        updateStyle(settings.rootId, visibility.held);
      }
    },
    get isSettled() {
      return visibility.isSettled;
    },
    place(
      target: Element,
      box: HTMLElement,
      arrow: HTMLElement | undefined,
      strategy: string,
      state: PlaceState
    ) {
      const transition = state.isFirst ? "none" : glide;
      const centred = box.style.transform.includes("translateX(calc(-50%");
      if (centred) {
        box.style.transform = "none";
      }
      const placed = findPlace(target, box, arrow, settings);
      if (arrow) {
        updateStyle(settings.arrowId, {
          ...arrowStyles(
            placed.name,
            placed.arrow,
            box.getBoundingClientRect(),
            isTooltip ? arrowSize : arrow.offsetWidth || arrowSize,
            isTooltip ? 0 : 1
          ),
          transition,
        });
      }
      box.dataset.placement = placed.name;
      const { x, y } = fromWindow(box, placed.x, placed.y, strategy);
      const { appears, styles: seen } = visibility.read(
        target,
        box,
        state.settles
      );
      const styles: Fields = {
        left: `${x}px`,
        position: strategy,
        top: `${y}px`,
        ...(settings.usesLayer ? { zIndex: layerOf(target) } : null),
        ...(centred ? { transform: "none" } : null),
        ...(settings.placement === "center"
          ? { transform: "translate(-50%, 50%)" }
          : null),
        ...seen,
        transition,
      };
      updateStyle(settings.rootId, styles);
      applyStyles(box, styles);
      if (appears) {
        box.removeAttribute(holding);
        box.dispatchEvent(new Event(revealed));
      }
    },
  };
};

const describe = (target: Fields, reason: string): Fields => ({
  reason,
  selector: target.selector,
  targetId: targetId(target),
});
/** Read what is around the target now, to notice that something has moved. */
const snapshotOf = (target: Element) => {
  const { height, width, x, y } = target.getBoundingClientRect();
  return [x, y, width, height, visibilityOf(target)].join(",");
};

/** Put a part of the content beside an element of the page and keep it there. */
export const overlay: Trait = ({ addHook }) => {
  const watch = stopwatch();
  let look: (() => void) | undefined;
  let attempt = new AbortController();
  let missing: (() => Element[]) | undefined;
  let isPlacedNow = false;

  const clear = () => {
    attempt.abort();
    attempt = new AbortController();
    isPlacedNow = false;
  };
  addHook("step.begin", (context) => {
    const { getTraitConfig, querySelector, step, updateStyle } = context;
    const settings = readSettings(getTraitConfig());
    const relations = readRelations(context, settings);
    const { parentTarget } = relations;
    const placer = createPlacer(context, settings, relations);
    const find = (target: Fields) => () =>
      withFilters(querySelector(selectorOf(target)), target);
    const findTarget = find(settings.target);
    const outerTarget = parentTarget ?? settings.target;
    const findOuter = find(outerTarget);
    if (!relations.hidesAtFirst) {
      updateStyle(settings.rootId, { position: "absolute" });
    }
    const report = (
      message: string,
      target: Fields,
      reason: string,
      retry: () => Element[]
    ) => {
      context.reportError(message, describe(target, reason));
      missing = retry;
    };
    const follow = (target: Element, box: HTMLElement, strategy: string) => {
      const { signal } = attempt;
      const arrow = partOf(context, settings.arrowId);
      let known = snapshotOf(target);
      let cancel: (() => void) | undefined;
      const draw = (state: PlaceState) =>
        placer.place(target, box, arrow, strategy, state);
      const drawSoon = () => {
        cancel?.();
        cancel = later(signal, calm, () => {
          if (target.isConnected && box.isConnected) {
            draw({ isFirst: !placer.isSettled, settles: true });
          }
        });
      };
      draw({ isFirst: true, settles: false });
      const options = { capture: true, passive: true, signal };
      window.addEventListener("scroll", drawSoon, options);
      window.addEventListener("resize", drawSoon, options);
      const sizes = new ResizeObserver(drawSoon);
      sizes.observe(box);
      signal.addEventListener("abort", () => sizes.disconnect(), {
        once: true,
      });
      const timer = setInterval(() => {
        const current = snapshotOf(target);
        if (current !== known) {
          known = current;
          drawSoon();
        }
      }, checkInterval);
      signal.addEventListener("abort", () => clearInterval(timer), {
        once: true,
      });
      drawSoon();
    };
    const keep = (target: Element) => {
      const { signal } = attempt;
      if (parentTarget) {
        return;
      }
      let isGone = false;
      whenRemoved(signal, findTarget, () => {
        const [next, ...others] = findTarget();
        if (next && next !== target && others.length === 0) {
          look?.();
          return;
        }
        isGone = true;
        clear();
        watch.start();
        report(
          `Target got removed => ${selectorOf(settings.target)}`,
          settings.target,
          "target_not_found",
          findTarget
        );
      });
      // A filter can stop matching without a change of the page's elements.
      watchPage(signal, () => {
        if (!isGone && findTarget().length !== 1) {
          look?.();
        }
      });
    };
    look = () => {
      clear();
      watch.start();
      const { signal } = attempt;
      const box = partOf(context, settings.rootId);
      if (box) {
        placer.hold(box);
      }
      const targets = findTarget();
      const outer = findOuter();
      const [target] = targets;
      if (targets.length > 1 || outer.length > 1) {
        const [wrong, retry, count] =
          targets.length > 1
            ? ([settings.target, findTarget, targets.length] as const)
            : ([outerTarget, findOuter, outer.length] as const);
        report(
          `Found ${count} elements for selector ${selectorOf(wrong)}.`,
          wrong,
          "target_duplicated",
          retry
        );
        return;
      }
      if (!box) {
        whenInserted(
          signal,
          () => step.querySelector(`#${CSS.escape(settings.rootId)}`),
          () => look?.()
        );
        return;
      }
      if (!target || outer.length === 0) {
        if (
          outer.length === 0 &&
          selectorOf(outerTarget).includes("|iframe|")
        ) {
          whenInserted(signal, findOuter, () => look?.());
          return;
        }
        context.reportError(
          `Could not find element for selector ${selectorOf(outerTarget)}.`,
          outer.length === 0 ? describe(outerTarget, "target_not_found") : {}
        );
        missing = findOuter;
        return;
      }
      let strategy = "absolute";
      if (relations.hidesAtFirst) {
        const isBound =
          isFixed(parentOf(target)) ||
          (parentTarget !== undefined &&
            isFixed(outer[0] ? parentOf(outer[0]) : null));
        strategy = isBound && !isElsewhere(target) ? "fixed" : "absolute";
        updateStyle(settings.rootId, { position: strategy });
      }
      follow(target, box, strategy);
      missing = undefined;
      keep(target);
      isPlacedNow = true;
      const time = watch.take();
      if (!parentTarget && !isOwnContent(target)) {
        step.targetResolved({
          confidence: 1,
          status: "healthy",
          strategy: "selector",
          targetId: targetId(settings.target),
          ...time,
        });
      }
    };
  });
  addHook("step.postrender", () => {
    if (!isPlacedNow) {
      look?.();
    }
  });
  addHook("step.end", clear);
  addHook("step.error", ({ step }) => {
    clear();
    if (missing) {
      const { signal } = attempt;
      whenInserted(signal, missing, () => {
        clear();
        step.recover({ errorId: undefined });
      });
    }
  });
};
