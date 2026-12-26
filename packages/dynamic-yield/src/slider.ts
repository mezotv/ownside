import { later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import type { Mark, Units } from "./units.js";

export interface Slide {
  element: HTMLElement;
  id: Value;
}
interface SliderOptions {
  height: number;
  /** Old sliders carry their marks on the stage and use links as slides. */
  legacy?: boolean;
  mark: Mark;
  /** Time between slides. 0 stops at the first one. */
  scrollSpeed: number;
  width: number;
}
const swipeWidth = 20;
const swipeHeight = 50;

const announceClick = (element: HTMLElement, id: Value, index: number) =>
  element.dispatchEvent(
    new CustomEvent("dyexpuclick", {
      bubbles: true,
      cancelable: true,
      detail: [{ id: String(id), idx: index }],
    })
  );
const dot = (index: number, last: boolean) => {
  const link = document.createElement("a");
  link.href = `#item-${index}`;
  link.setAttribute("role", "button");
  link.setAttribute("aria-label", String(index));
  const mark = document.createElement("div");
  Object.assign(mark.style, {
    border: "1px solid #ffffff",
    borderRadius: "6px",
    display: "block",
    height: "10px",
    width: "10px",
  });
  Object.assign(link.style, {
    boxSizing: "content-box",
    display: "inline-block",
    overflow: "hidden",
    padding: "10px 10px",
  });
  if (last) {
    link.style.marginRight = "0";
  }
  link.append(mark);
  return link;
};

/**
 * Show slides on top of each other, one at a time. Only clicks are reported: the
 * original never recognizes that a slider is in view, so it reports no slide as seen.
 */
export const showSlider = (
  root: HTMLElement,
  slides: Slide[],
  { height, legacy = false, mark, scrollSpeed, width }: SliderOptions,
  { signal, units }: { signal: AbortSignal; units: Units }
) => {
  const stage = document.createElement("div");
  stage.setAttribute(
    "style",
    `position:relative;max-width:${width}px;height:0;padding-bottom:calc(${height}% / ${width} * 100);`
  );
  if (!legacy) {
    root.setAttribute(
      "style",
      `position:relative;max-width:${width}px;max-height:${height}px;`
    );
  }
  const marked = legacy ? stage : root;
  units.mark(marked, { ...mark, variation: undefined }, true);
  const items = slides.map(({ element, id }) => {
    const item = legacy ? element : document.createElement("div");
    item.dataset.dyVarId = String(id);
    Object.assign(item.style, {
      opacity: "0",
      pointerEvents: "none",
      position: "absolute",
      transition: "opacity 1s",
    });
    if (!legacy) {
      item.append(element);
    }
    return item;
  });
  stage.append(...items);
  root.append(stage);

  let current = 0;
  let held = false;
  let cancel: (() => void) | undefined;
  const listen = <Type extends keyof HTMLElementEventMap>(
    type: Type,
    listener: (event: HTMLElementEventMap[Type]) => void,
    capture = false
  ) => stage.addEventListener(type, listener, { capture, signal });

  const controls = document.createElement("div");
  Object.assign(controls.style, {
    bottom: "0",
    height: "40px",
    left: "50%",
    maxHeight: `${height}px`,
    opacity: scrollSpeed > 0 ? "0" : "1",
    position: "absolute",
    textAlign: "center",
    transition: "opacity 0.3s",
    zIndex: "1",
  });
  const dots = items.map((_item, index) =>
    dot(index, index === items.length - 1)
  );
  const paint = () => {
    for (const [index, item] of items.entries()) {
      item.style.opacity = index === current ? "1" : "0";
      item.style.pointerEvents = index === current ? "auto" : "none";
    }
    for (const [index, link] of dots.entries()) {
      const active = index === current;
      link.ariaCurrent = String(active);
      if (link.firstChild instanceof HTMLElement) {
        link.firstChild.classList.toggle("current", active);
        link.firstChild.style.background = active ? "#ffffff" : "#595959";
        link.firstChild.style.borderColor = active ? "#595959" : "#ffffff";
      }
    }
  };
  const go = (index: number) => {
    current = (index + items.length) % items.length;
    paint();
  };
  const schedule = () => {
    cancel?.();
    if (scrollSpeed > 0 && !held) {
      cancel = later(signal, scrollSpeed, () => {
        go(current + 1);
        schedule();
      });
    }
  };
  const hold = () => {
    held = true;
    cancel?.();
  };
  const release = () => {
    held = false;
    schedule();
  };
  const click = () => {
    const slide = slides[current];
    if (slide?.id) {
      announceClick(stage, slide.id, current);
    }
  };

  if (items.length > 1) {
    const row = document.createElement("div");
    Object.assign(row.style, {
      direction: "ltr",
      display: "inline-block",
      marginLeft: "-100%",
      position: "relative",
      top: "calc(100% - 32px)",
      zIndex: "2",
    });
    for (const [index, link] of dots.entries()) {
      link.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          go(index);
        },
        { signal }
      );
      link.addEventListener("focus", () => {
        controls.style.outline = "2px solid #f7c433";
      });
      link.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    row.append(...dots);
    controls.append(row);
    if (scrollSpeed > 0) {
      listen("mouseenter", () => (controls.style.opacity = "1"));
      listen("mouseleave", () => (controls.style.opacity = "0"));
    }
  }
  stage.append(controls);

  let start: Touch | undefined;
  listen("touchstart", (event) => {
    [start] = event.touches;
  });
  listen("touchend", (event) => {
    const [end] = event.changedTouches;
    if (start && end && Math.abs(end.screenY - start.screenY) < swipeHeight) {
      const distance = end.screenX - start.screenX;
      if (Math.abs(distance) > swipeWidth) {
        go(current + (distance > 0 ? -1 : 1));
        schedule();
      }
    }
  });
  listen("mouseover", hold);
  listen("mouseout", release);
  listen("focus", hold, true);
  listen("blur", release, true);
  listen("mousedown", click);
  units.watchSlides(marked, stage);
  paint();
  schedule();
};
