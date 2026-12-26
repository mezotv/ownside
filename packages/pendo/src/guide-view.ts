import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { hideOutside, highlighted, moveBackdrop } from "./guide-backdrop.js";
import {
  focusWhenReady,
  keepFocus,
  labelDialog,
  linkFocus,
} from "./guide-focus.js";
import { containerNodeOf } from "./guide-model.js";
import { attachPointOf, mountStep, raiseAsPopover } from "./guide-mount.js";
import type { NodeBuilder } from "./guide-nodes.js";
import { fitContent, growRows, layOutRows } from "./guide-rows.js";
import { fitHeight, fitWidth } from "./guide-size.js";
import type { Caret } from "./guide-tooltip.js";
import { placeTooltip } from "./guide-tooltip.js";
import type { Step, StepView } from "./guide-types.js";
import { leadingInteger, leadingNumber } from "./lengths.js";
import { at, textAt } from "./paths.js";
import { findOne } from "./selectors.js";
import {
  areaOf,
  innerViewport,
  isVisible,
  scrollHolders,
  viewport,
} from "./visibility.js";

const darkMark = "data-pendo-dark-mode";
const usualDepth = "300000";
const scrollRest = 10;
const whole = (text: string | null | undefined) =>
  leadingInteger(text ?? "") || 0;
/** The page switches a step to its dark colors with a selector. */
export const wantsDark = (step: Step) => {
  const selector = textAt(step.attributes, "darkMode.selector");
  try {
    return Boolean(selector && document.querySelector(selector));
  } catch {
    return false;
  }
};
const caretOf = (inner: HTMLElement | null): Caret => ({
  background: inner?.style.backgroundColor ?? "",
  borderColor: inner?.style.borderColor ?? "",
  borderWidth: whole(inner?.style.borderWidth),
  height: whole(inner?.dataset.caretHeight),
  width: whole(inner?.dataset.caretWidth),
});
const scrollToTooltip = (target: Element, base: HTMLElement, asked: string) => {
  scrollHolders(target);
  const first = areaOf(target);
  const second = areaOf(base);
  const { height, width } = viewport();
  const top = Math.min(first.top, second.top);
  const left = Math.min(first.left, second.left);
  const bottom = Math.max(first.bottom, second.bottom);
  const right = Math.max(first.right, second.right);
  const isInView =
    top >= window.scrollY &&
    left >= window.scrollX &&
    bottom <= window.scrollY + height &&
    right <= window.scrollX + width;
  if (isInView || second.fixed) {
    return;
  }
  const { overflowX, overflowY } = window.getComputedStyle(document.body);
  window.scrollTo({
    behavior: "instant",
    left: overflowX === "hidden" ? 0 : Math.max(0, right - width),
    top:
      overflowY === "hidden"
        ? 0
        : Math.max(0, asked === "top" ? top : bottom - height),
  });
};
const scrollToTarget = (target: Element) => {
  scrollHolders(target);
  const { bottom, fixed, left, right, top } = areaOf(target);
  if (fixed) {
    return;
  }
  const { height, width } = viewport();
  const { scrollX, scrollY } = window;
  const down = Math.min(Math.max(scrollY, bottom - height), top);
  const across = Math.min(Math.max(scrollX, right - width), left);
  if (down !== scrollY || across !== scrollX) {
    window.scrollTo(across, down);
  }
};
export interface ViewOptions {
  build: NodeBuilder;
  /** The nodes to draw. */
  content: Fields | undefined;
  context: Context;
  onEscape: (step: Step) => void;
  /** Add what other features draw, such as a watermark. */
  onMounted?: (step: Step, view: StepView) => void;
}
/** A step made from the nodes of another one gets an ID of its own. */
const nameContainer = (node: Fields | undefined, step: Step) => {
  const id = `pendo-g-${step.id}`;
  const known = textAt(node, "props.id");
  if (node && known !== id && known !== `pendo-g-${step.guide.id}`) {
    node.props = { ...fieldsOf(node.props), id };
  }
};
const markBase = (
  base: HTMLElement,
  inner: HTMLElement | null,
  { guide, isDark }: Step,
  isTooltip: boolean
) => {
  base.classList.toggle("_pendo-guide-tt_", isTooltip);
  if (guide.isWalkthrough) {
    base.classList.add("_pendo-guide-walkthrough_");
  }
  if (inner) {
    if (isDark) {
      inner.setAttribute(darkMark, "");
    }
    labelDialog(inner, guide.name);
  }
};
const askedSide = ({ attributes }: Step) =>
  String(attributes.layoutDir || "auto");
const containerIn = (base: HTMLElement, id = base.id) =>
  base.id === id
    ? base
    : (base.querySelector<HTMLElement>(`#${CSS.escape(id)}`) ?? base);
/** Nothing shows, or takes room, until the step has its place. */
const hideAtFirst = (
  base: HTMLElement,
  container: HTMLElement,
  takesNoRoom: boolean
) => {
  container.style.visibility = "hidden";
  base.style.visibility = "hidden";
  if (takesNoRoom) {
    Object.assign(base.style, { height: "0", overflow: "hidden", width: "0" });
  }
};
/** Hear once from every picture, whether it loads or fails. */
const onPictures = (
  pictures: HTMLElement[],
  signal: AbortSignal,
  onDone: () => void
) => {
  for (const picture of pictures) {
    picture.addEventListener("load", onDone, { once: true, signal });
    picture.addEventListener("error", onDone, { once: true, signal });
  }
};
/** Mark videos until they have loaded. */
const followVideos = (base: HTMLElement) => {
  for (const wrapper of base.querySelectorAll<HTMLElement>(
    ".pendo-video-wrapper"
  )) {
    for (const frame of wrapper.querySelectorAll("iframe")) {
      wrapper.dataset.pendoVideoLoading = "";
      frame.addEventListener("load", () => {
        delete wrapper.dataset.pendoVideoLoading;
      });
    }
  }
};
const drawPart = (
  element: HTMLElement,
  name: string,
  depth: string,
  styles: Record<string, string>
) => {
  element.className = name;
  Object.assign(element.style, { position: "absolute", zIndex: depth });
  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value);
  }
  return element;
};
/** Draw a step, keep it in place and take it away again. */
export const createStepView = (
  step: Step,
  { build, content, context, onEscape, onMounted }: ViewOptions
): StepView | undefined => {
  const { config, report } = context;
  const { guide } = step;
  if (!content) {
    return;
  }
  const node = containerNodeOf(content);
  nameContainer(node, step);
  const own = new AbortController();
  const signal = AbortSignal.any([context.signal, own.signal]);
  step.isDark = wantsDark(step);
  const root = attachPointOf(config).getRootNode();
  const built = build(content, step, root);
  const base = built.element;
  const container = containerIn(base, textAt(node, "props.id"));
  const inner = base.querySelector<HTMLElement>("#pendo-guide-container");
  const isTooltip =
    container.dataset.verticalAlignment === "Relative to Element";
  const isCenter = Boolean(guide.attributes.resourceCenter);
  markBase(base, inner, step, isTooltip);
  followVideos(base);
  hideAtFirst(base, container, isTooltip && !isCenter);
  if (!mountStep(step, base, context)) {
    built.removeRules();
    return;
  }
  const caret = document.createElement("div");
  const border = document.createElement("div");
  const asked = askedSide(step);
  /** The width of a tooltip can be a part of the room beside its target. */
  const fitBesideTarget = () => {
    const width = textAt(node, "props.style.width") ?? "";
    const { target } = step;
    if (!target || !width.includes("vw")) {
      return;
    }
    const area = areaOf(target);
    const share = leadingNumber(width) / 100;
    const reach = whole(inner?.dataset.caretWidth);
    let next = container.offsetWidth;
    if (!step.data.elementPathRule) {
      next -= reach;
    } else if (asked === "left") {
      next = Math.max(0, (area.left - reach) * share);
    } else if (asked === "right") {
      next = Math.max(0, (innerViewport().width - area.right - reach) * share);
    }
    const { maxWidth, minWidth } = container.style;
    next = Math.min(next, whole(maxWidth) || Infinity);
    container.style.width = `${Math.max(next, whole(minWidth))}px`;
  };
  let hasPlace = false;
  /** The resource center keeps its size while its views change. */
  const sizeOf = () => {
    if (!hasPlace) {
      return { height: container.offsetHeight, width: container.offsetWidth };
    }
    const style = window.getComputedStyle(isCenter ? base : container);
    return { height: whole(style.height), width: whole(style.width) };
  };
  const placeAtTarget = () => {
    const { target } = step;
    if (!target) {
      return;
    }
    const area = areaOf(target);
    const placed = placeTooltip({
      asked,
      box: sizeOf(),
      caret: caretOf(inner),
      onScreen: target.getBoundingClientRect(),
      screen: innerViewport(),
      target: area,
    });
    hasPlace = true;
    if (area.fixed || !isCenter) {
      container.style.position = "absolute";
    }
    if (!isCenter) {
      Object.assign(base.style, {
        height: "auto",
        overflow: "visible",
        width: "auto",
      });
    }
    base.style.zIndex = container.style.zIndex || usualDepth;
    if (step.data.elementPathRule) {
      Object.assign(base.style, {
        left: `${placed.left}px`,
        position: area.fixed ? "fixed" : "absolute",
        top: `${placed.top}px`,
      });
    }
    if (placed.caret && inner?.parentElement) {
      inner.parentElement.append(
        drawPart(
          caret,
          `pendo-tooltip-caret pendo-tooltip-caret--${placed.direction}`,
          "11",
          placed.caret
        )
      );
      if (placed.caretBorder) {
        inner.parentElement.append(
          drawPart(
            border,
            "pendo-tooltip-caret-border",
            "10",
            placed.caretBorder
          )
        );
      }
    }
    const watermark = base.querySelector<HTMLElement>("#pendo-watermark");
    if (watermark && placed.direction === "top" && placed.isLeftOfTarget) {
      Object.assign(watermark.style, { bottom: "100%", top: "auto" });
    }
  };
  let hasScrolled = false;
  const position = () => {
    const { target } = step;
    if (isTooltip) {
      placeAtTarget();
    }
    if (target && target !== document.body && !hasScrolled) {
      hasScrolled = true;
      if (isTooltip) {
        scrollToTooltip(target, container, asked);
        placeAtTarget();
      } else {
        scrollToTarget(target);
      }
    }
  };
  const lineUp = () =>
    layOutRows(container, Boolean(guide.attributes.useFlexbox));
  const measure = () => {
    fitWidth(container);
    fitContent(container);
    if (!isCenter) {
      lineUp();
    }
    fitHeight(container);
    if (inner?.style.overflow === "auto") {
      fitContent(container);
      lineUp();
    }
  };
  const reveal = () => {
    if (isCenter) {
      lineUp();
    }
    container.style.visibility = "visible";
    base.style.visibility = "visible";
  };
  growRows(base);
  if (isTooltip) {
    fitBesideTarget();
  }
  let waiting = built.pictures.length;
  const appear = () => {
    if (waiting === 0) {
      measure();
      position();
      reveal();
    }
  };
  onPictures(built.pictures, signal, () => {
    waiting -= 1;
    appear();
  });
  appear();
  let isResting = false;
  const follow = () => {
    if (isResting) {
      return;
    }
    isResting = true;
    later(signal, scrollRest, () => {
      isResting = false;
      if (isTooltip) {
        const isInView = isVisible(step.target);
        base.style.display = isInView ? "block" : "none";
        if (isInView) {
          placeAtTarget();
        }
      }
      moveBackdrop(step, base);
    });
  };
  if (isTooltip || at(step.attributes, "blockOutUI.enabled")) {
    addEventListener("scroll", follow, { capture: true, signal });
  }
  const undo: (() => void)[] = [];
  const view: StepView = {
    base,
    container,
    fit() {
      if (waiting <= 0) {
        lineUp();
        fitHeight(container);
      }
    },
    place() {
      if (isTooltip && waiting <= 0 && base.style.display !== "none") {
        placeAtTarget();
      }
      moveBackdrop(step, base);
    },
    redraw() {
      context.hub.trigger("beforeUpdate", step);
      if (waiting <= 0) {
        measure();
        if (isTooltip) {
          placeAtTarget();
        }
        moveBackdrop(step, base);
      }
      context.hub.trigger("updated", step);
    },
    remove() {
      own.abort();
      for (const cleanup of undo) {
        cleanup();
      }
      built.removeRules();
      base.remove();
    },
  };
  onMounted?.(step, view);
  try {
    raiseAsPopover(step, base);
    if (base.querySelector("#pendo-backdrop")) {
      undo.push(
        hideOutside(base, highlighted(step), config.flag("useInertForBackdrop"))
      );
    }
    const dialog = container.querySelector(
      '[id^="pendo-guide-container"][role="dialog"]'
    );
    const focusesItself = Boolean(step.attributes.isAutoFocus);
    let isTrapped = false;
    if (focusesItself && inner) {
      focusWhenReady(signal, inner);
      isTrapped = keepFocus(signal, inner, () => highlighted(step), config);
      undo.push(hideOutside(base, [], false));
    }
    if (isCenter) {
      if (!focusesItself) {
        focusWhenReady(signal, inner ?? container);
      }
      const opener =
        guide.launchMethod === "dom"
          ? findOne(textAt(guide.attributes, "activation.selector"))
          : undefined;
      if (opener instanceof HTMLElement) {
        linkFocus(signal, base, opener, config);
      }
    }
    if (!isCenter) {
      dialog?.setAttribute("aria-modal", String(isTrapped));
    }
  } catch (error) {
    report(
      "Pendo could not prepare a step for keyboards",
      error instanceof Error ? error : undefined
    );
  }
  addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Escape") {
        onEscape(step);
      }
    },
    { capture: true, signal }
  );
  return view;
};
