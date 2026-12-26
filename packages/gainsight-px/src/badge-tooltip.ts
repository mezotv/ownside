import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import { contentOf } from "./content-markup.js";
import { addShadow } from "./guide-popup-style.js";
import { anchorOf, placePopper } from "./popper.js";
import { scopeCss, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";

const distance = 10;
const enterTime = 300;
const leaveTime = 250;
/** How far the pointer may leave a tooltip before it closes. */
const border = 2;
const unpainted = "#06f263";
const area = "apt-badge-tippy";

let count = 0;
const nextId = () => {
  count += 1;
  return `tippy-${count}`;
};
const divOf = (className: string) => {
  const element = document.createElement("div");
  element.className = className;
  return element;
};
/** Put the text of the account in one element. */
const bodyOf = (text: string, color: Value, settings: Settings) => {
  const root = contentOf(text, settings);
  if (root.children.length === 1) {
    return root;
  }
  const wrapper = document.createElement("div");
  if (root.children.length === 0 && color !== unpainted) {
    wrapper.style.color = textOf(color) ?? "";
  }
  wrapper.append(root);
  return wrapper;
};
const isFar = (boxes: Element[], { clientX, clientY }: MouseEvent) => {
  const areas = boxes.map((box) => box.getBoundingClientRect());
  return (
    Math.min(...areas.map(({ top }) => top)) - clientY > border ||
    clientY - Math.max(...areas.map(({ bottom }) => bottom)) > border ||
    Math.min(...areas.map(({ left }) => left)) - clientX > border ||
    clientX - Math.max(...areas.map(({ right }) => right)) > border
  );
};
const isInside = (box: Element, target: EventTarget | null) =>
  target instanceof Node && box.contains(target);

export interface TooltipOptions {
  /** The badge that the tooltip explains. */
  badge: HTMLElement;
  isDark: boolean;
  layer: string;
  /** What the account chose for the tooltip. */
  look: Fields;
  /** Whether a click opens the tooltip instead of the pointer or the focus. */
  opensOnClick: boolean;
  settings: Settings;
  styles: Fields;
}

/** The text that opens beside a badge. */
export class BadgeTooltip {
  readonly #arrow: HTMLElement | undefined;
  readonly #content = divOf("tippy-content");
  readonly #controller = new AbortController();
  readonly #options: TooltipOptions;
  readonly #popper = divOf(`tippy-popper ${area}`);
  readonly #tooltip = divOf("tippy-tooltip badge-theme");
  #cancelRemoval: (() => void) | undefined;
  #isOpen = false;
  /** A click that closes the tooltip does not open it again. */
  #isResting = false;
  #open: AbortController | undefined;
  #watch: AbortController | undefined;
  constructor(options: TooltipOptions) {
    this.#options = options;
    const { showTooltipArrow } = options.look;
    if (!isPresent(showTooltipArrow) || showTooltipArrow) {
      this.#arrow = divOf("tippy-arrow");
    }
    this.#build();
    this.#style();
    this.#listen();
    this.#expand();
  }
  get isOpen() {
    return this.#isOpen;
  }
  #build() {
    const { layer, look, settings } = this.#options;
    const popper = this.#popper;
    const tooltip = this.#tooltip;
    const content = this.#content;
    popper.setAttribute("aria-live", "polite");
    popper.style.position = "absolute";
    popper.style.left = "0px";
    popper.style.top = "0px";
    popper.style.zIndex = layer;
    tooltip.id = nextId();
    tooltip.tabIndex = -1;
    tooltip.setAttribute("role", "tooltip");
    tooltip.dataset.animation = "fade";
    tooltip.dataset.interactive = "";
    tooltip.style.maxWidth = "none";
    if (this.#arrow) {
      tooltip.dataset.arrow = "";
      tooltip.append(this.#arrow);
    }
    content.append(bodyOf(textOf(look.text) ?? "", look.textColor, settings));
    tooltip.append(content);
    popper.append(tooltip);
    this.#paint("hidden");
  }
  #style() {
    const { isDark, look, settings, styles } = this.#options;
    const tooltip = this.#tooltip;
    const { style } = this.#content;
    if (!look.autoHeight && look.height) {
      style.height = `${String(look.height)}px`;
    }
    if (look.width) {
      style.width = `${String(look.width)}px`;
    }
    const color = textOf(look.backgroundColor) ?? "";
    tooltip.style.backgroundColor = color;
    if (this.#arrow) {
      this.#arrow.style.color = color;
    }
    if (look.shadow && look.shadowSettings) {
      addShadow(tooltip, look.shadowSettings);
    }
    const theme = isDark ? styles.darkThemeStyle : styles.lightThemeStyle;
    for (const css of [theme, styles.cssLibraryStyle]) {
      const text = textOf(css);
      if (text?.trim()) {
        tooltip.append(styleElement(scopeCss(text, `.${area}`), settings));
      }
    }
  }
  #paint(state: string) {
    this.#tooltip.dataset.state = state;
    this.#content.dataset.state = state;
  }
  #expand() {
    this.#options.badge.setAttribute("aria-expanded", String(this.#isOpen));
  }
  #listen() {
    const { badge, opensOnClick } = this.#options;
    const { signal } = this.#controller;
    if (opensOnClick) {
      const toggle = () => (this.#isOpen ? this.#leave() : this.#enter());
      badge.addEventListener("click", toggle, { signal });
      return;
    }
    const watch = () => this.#watchPointer();
    badge.addEventListener("mouseenter", () => this.#enter(), { signal });
    badge.addEventListener("focus", () => this.#enter(), { signal });
    badge.addEventListener("mouseleave", watch, { signal });
    this.#popper.addEventListener("mouseleave", watch, { signal });
    badge.addEventListener(
      "blur",
      ({ relatedTarget }) => {
        if (!isInside(this.#popper, relatedTarget)) {
          this.#leave();
        }
      },
      { signal }
    );
    // The focus that comes back with the window must not open the tooltip.
    window.addEventListener(
      "blur",
      () => {
        if (document.activeElement === badge && !this.#isOpen) {
          badge.blur();
        }
      },
      { signal }
    );
  }
  /** Close once the pointer is away from both the badge and the tooltip. */
  #watchPointer() {
    const { badge } = this.#options;
    this.#watch?.abort();
    const watch = new AbortController();
    const signal = AbortSignal.any([watch.signal, this.#controller.signal]);
    this.#watch = watch;
    const leave = () => {
      watch.abort();
      this.#leave();
    };
    this.#options.settings.root.addEventListener("mouseleave", leave, {
      signal,
    });
    document.addEventListener(
      "mousemove",
      (event) => {
        const isOver =
          isInside(badge, event.target) || isInside(this.#popper, event.target);
        if (!isOver && isFar([this.#popper, this.#tooltip], event)) {
          leave();
        }
      },
      { signal }
    );
  }
  #enter() {
    if (!this.#isResting) {
      this.show();
    }
  }
  #leave() {
    const { signal } = this.#controller;
    window.requestAnimationFrame(() => {
      if (!signal.aborted) {
        this.hide();
      }
    });
  }
  #pressed(target: EventTarget | null) {
    const { badge, opensOnClick } = this.#options;
    if (
      isInside(this.#popper, target) ||
      (opensOnClick && isInside(badge, target))
    ) {
      return;
    }
    this.hide();
    this.#isResting = true;
    later(this.#controller.signal, 0, () => {
      this.#isResting = false;
    });
  }
  show() {
    if (this.#isOpen) {
      return;
    }
    this.#isOpen = true;
    this.#cancelRemoval?.();
    const open = new AbortController();
    this.#open = open;
    document.addEventListener(
      "mousedown",
      ({ target }) => this.#pressed(target),
      {
        capture: true,
        signal: open.signal,
      }
    );
    const popper = this.#popper;
    popper.style.visibility = "visible";
    popper.style.transitionDuration = "0ms";
    this.#time(enterTime);
    this.#options.settings.root.append(popper);
    this.#follow(open.signal);
    this.#paint("visible");
    this.#expand();
  }
  #time(duration: number) {
    for (const element of [this.#tooltip, this.#content]) {
      element.style.transitionDuration = `${duration}ms`;
    }
  }
  /** Stay beside the badge for as long as the tooltip shows. */
  #follow(signal: AbortSignal) {
    const place = () => {
      if (!signal.aborted) {
        this.place();
        window.requestAnimationFrame(place);
      }
    };
    place();
  }
  place() {
    const { badge, look, settings } = this.#options;
    const tooltip = this.#tooltip;
    const anchor = anchorOf(fieldsOf(look.positionSettings), true);
    const isOut = placePopper(
      this.#popper,
      badge,
      { ...anchor, arrow: this.#arrow, distance },
      settings
    );
    tooltip.dataset.placement = anchor.placement;
    tooltip.toggleAttribute("data-out-of-boundaries", isOut);
    const [side] = anchor.placement.split("-", 1);
    const isAcross = side === "left" || side === "right";
    const gap = `${side === "bottom" || side === "right" ? distance : -distance}px`;
    tooltip.style.left = isAcross ? gap : "0px";
    tooltip.style.top = isAcross ? "0px" : gap;
  }
  hide(duration = leaveTime) {
    if (!this.#isOpen) {
      return;
    }
    this.#isOpen = false;
    this.#open?.abort();
    this.#popper.style.visibility = "hidden";
    this.#time(duration);
    this.#paint("hidden");
    this.#expand();
    if (duration === 0) {
      this.#popper.remove();
      return;
    }
    this.#cancelRemoval = later(this.#controller.signal, duration, () =>
      this.#popper.remove()
    );
  }
  destroy() {
    this.#controller.abort();
    this.#open?.abort();
    this.#popper.remove();
  }
}
