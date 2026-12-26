import { later } from "@ownside/core/client";

import { frameScheme, readScheme } from "./color-scheme.js";
import { findFrame, readDisplay } from "./display.js";
import { create, find } from "./dom.js";
import { tooltipStyles } from "./frame-styles.js";
import { findScrollers, isInView, placeTooltip } from "./placement.js";
import type { Placement } from "./placement.js";
import type { Session } from "./session.js";
import type { DisplaySettings, ShownMessage, Side } from "./types.js";

const wrapperId = ({ instanceId }: ShownMessage) =>
  `gist-tooltip-${instanceId}`;
const partOf = (message: ShownMessage, name: string) =>
  document.querySelector<HTMLElement>(`#${wrapperId(message)} .${name}`);
/** The arrow sits on the side of the tooltip that faces the target. */
const arrowSides: Record<Side, Side> = {
  bottom: "top",
  left: "right",
  right: "left",
  top: "bottom",
};

const move = (
  tip: HTMLElement,
  { arrowOffset, left, side, top }: Placement
) => {
  tip.style.position = "absolute";
  tip.style.top = `${top + scrollY}px`;
  tip.style.left = `${left + scrollX}px`;
  const arrow = tip.querySelector<HTMLElement>(".gist-tooltip-arrow");
  if (!arrow) {
    return;
  }
  arrow.className = `gist-tooltip-arrow gist-arrow-${arrowSides[side]}`;
  const vertical = side === "top" || side === "bottom";
  const middle = `calc(50% + ${arrowOffset}px)`;
  arrow.style.left = vertical ? middle : "";
  arrow.style.top = vertical ? "" : middle;
};

/** Wait until smooth scrolling ends, at most a second. */
const settled = async (target: Element, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const end = Date.now() + 1000;
  let last = target.getBoundingClientRect();
  let still = 0;
  const check = () => {
    const box = target.getBoundingClientRect();
    const moved =
      Math.abs(box.top - last.top) >= 1 || Math.abs(box.left - last.left) >= 1;
    still = moved ? 0 : still + 1;
    last = box;
    if (still >= 2 || Date.now() > end) {
      resolve(null);
    } else {
      later(signal, 50, check);
    }
  };
  later(signal, 50, check);
  signal.addEventListener("abort", () => resolve(null), { once: true });
  await promise;
};

/** Scroll to the target, unless the tooltip would not fit there either. */
const bringIntoView = async (
  tip: HTMLElement,
  target: HTMLElement,
  side: Side,
  signal: AbortSignal
) => {
  const box = target.getBoundingClientRect();
  const scrollers = findScrollers(target);
  if (isInView(box, scrollers)) {
    return true;
  }
  const centered = new DOMRect(
    Math.max(0, (innerWidth - box.width) / 2),
    Math.max(0, (innerHeight - box.height) / 2),
    box.width,
    box.height
  );
  if (!placeTooltip(tip.getBoundingClientRect(), centered, side)) {
    return false;
  }
  target.scrollIntoView({
    behavior: "smooth",
    block: "center",
    inline: "center",
  });
  await settled(target, signal);
  return isInView(target.getBoundingClientRect(), scrollers);
};

interface Follower {
  place: () => void;
  stop: () => void;
}

/** Messages that point at an element and follow it. */
export class Tooltips {
  readonly #followers = new Map<string, Follower>();
  readonly #session: Session;

  constructor(session: Session) {
    this.#session = session;
  }

  mount(message: ShownMessage, frame: HTMLIFrameElement) {
    this.remove(message);
    const id = wrapperId(message);
    const display = readDisplay(message);
    const scheme = frameScheme(this.#session.config.colorScheme);
    const side = arrowSides[display.tooltipPosition ?? "top"];
    frame.className = "gist-tooltip-frame";
    document.body.append(
      create(
        "div",
        { id },
        create(
          "div",
          { className: "gist-tooltip-outer" },
          create("style", { textContent: tooltipStyles(id, display, scheme) }),
          create(
            "div",
            { className: "gist-tooltip-container" },
            create("div", {
              className: `gist-tooltip-arrow gist-arrow-${side}`,
            }),
            create("div", { className: "gist-tooltip-frame-clip" }, frame)
          )
        )
      )
    );
  }

  /** Show a loaded tooltip. The result tells whether there was room for it. */
  async reveal(message: ShownMessage) {
    const { signal } = this.#session;
    const target = find(
      message.properties?.gist?.elementId || message.elementId
    );
    const tip = partOf(message, "gist-tooltip-outer");
    if (!target || !tip) {
      return false;
    }
    this.#followers.get(message.instanceId)?.stop();
    const side = readDisplay(message).tooltipPosition ?? "bottom";
    const visible = await bringIntoView(tip, target, side, signal);
    if (!visible || signal.aborted) {
      return false;
    }
    const follower = this.#follow(message, tip, target, side);
    if (!follower || tip.style.display === "none") {
      follower?.stop();
      return false;
    }
    partOf(message, "gist-tooltip-container")?.classList.add("gist-visible");
    return true;
  }

  /** Keep the tooltip next to its target. It leaves with the target. */
  #follow(
    message: ShownMessage,
    tip: HTMLElement,
    target: HTMLElement,
    side: Side
  ) {
    const active = new AbortController();
    const signal = AbortSignal.any([active.signal, this.#session.signal]);
    const scrollers = findScrollers(target);
    let drawing = 0;
    const place = () => {
      if (!target.isConnected || !tip.isConnected) {
        this.remove(message);
        active.abort();
        return;
      }
      const box = target.getBoundingClientRect();
      tip.style.display = "";
      const placement = isInView(box, scrollers)
        ? placeTooltip(tip.getBoundingClientRect(), box, side)
        : undefined;
      if (placement) {
        move(tip, placement);
      } else {
        tip.style.display = "none";
      }
    };
    const schedule = () => {
      drawing ||= requestAnimationFrame(() => {
        drawing = 0;
        place();
      });
    };
    place();
    if (active.signal.aborted) {
      return;
    }
    for (const area of [window, ...scrollers]) {
      area.addEventListener("scroll", schedule, { passive: true, signal });
    }
    window.addEventListener("resize", schedule, { passive: true, signal });
    const observer = new MutationObserver(() => {
      if (!target.isConnected) {
        schedule();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    signal.addEventListener("abort", () => {
      observer.disconnect();
      cancelAnimationFrame(drawing);
    });
    const follower = { place, stop: () => active.abort() };
    this.#followers.set(message.instanceId, follower);
    return follower;
  }

  resize(message: ShownMessage, height: number) {
    const frame = findFrame(message);
    if (frame && height > 0) {
      frame.style.height = `${height}px`;
      this.#followers.get(message.instanceId)?.place();
    }
  }

  /** Use the colors and the shadow of one step. */
  restyle(message: ShownMessage, wanted: DisplaySettings | undefined) {
    const container = partOf(message, "gist-tooltip-container");
    if (!container) {
      return;
    }
    if (wanted) {
      for (const [property, value] of [
        ["--gist-tooltip-arrow-color", wanted.tooltipArrowColor],
        ["--gist-tooltip-arrow-color-dark", wanted.tooltipArrowColorDark],
        ["--gist-tooltip-shadow", wanted.tooltipShadow],
      ] as const) {
        container.style.setProperty(property, value ?? "");
      }
    }
    container.style.colorScheme =
      readScheme(this.#session.config.colorScheme) ?? "light dark";
  }

  remove(message: ShownMessage) {
    this.#followers.get(message.instanceId)?.stop();
    this.#followers.delete(message.instanceId);
    document.querySelector(`#${wrapperId(message)}`)?.remove();
  }
}
