import type { Fields } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";

import { backgroundOf, addStyles, paintOverlay } from "./engagement-tools.js";
import type { EngagementTools, Presenter } from "./engagement-tools.js";
import type { Engagement, StepPlace } from "./engagement.js";
import { canSnooze, isPositive } from "./engagement.js";
import { announceLinks, trackedContent } from "./links.js";
import type { Modal } from "./modal.js";
import { lengthOf, placeInWindow } from "./placement.js";
import { outerArea, scopeCss, styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";
import { sliderIcon } from "./slider-icons.js";
import { createSnooze } from "./snooze.js";
import {
  assignTabs,
  firstTab,
  holdFocus,
  keepFocusOn,
  onEnter,
  pressWithEnter,
} from "./tabbing.js";

const type = "IN_APP_CAROUSEL";
const second = 1000;
const highest = 2_147_483_647;
const area = ".px-engagement-wrapper-slider";
const pixels = (value: Fields[string]) => `${String(value)}px`;
const box = (className: string, ...children: Node[]) => {
  const element = document.createElement("div");
  element.className = className;
  element.append(...children);
  return element;
};
const arrowButton = (direction: "left" | "right", icon: Fields[string]) => {
  const button = document.createElement("span");
  button.className = `aptr-nav-button aptr-arrow-${direction}`;
  button.setAttribute("role", "button");
  button.setAttribute("aria-label", direction === "left" ? "previous" : "next");
  button.append(sliderIcon(icon));
  return button;
};
const setIcon = (
  button: HTMLElement,
  name: Fields[string],
  { backgroundColor, color }: Fields
) => {
  const icon = sliderIcon(name);
  icon.style.stroke = String(color);
  icon.style.fill = String(color);
  button.style.backgroundColor = String(backgroundColor);
  button.querySelector(".aptr-arrow-icon")?.replaceWith(icon);
};
interface Slide {
  element: HTMLElement;
  fields: Fields;
  isMeasured: boolean;
  offset: number;
  place: StepPlace;
}
const paintSlide = ({ style }: HTMLElement, slide: Fields) => {
  const { backgroundColor, backgroundFill, backgroundImage } = slide;
  if (slide.backgroundType === "IMAGE" && backgroundImage) {
    style.background = String(backgroundImage);
  } else {
    const color =
      slide.backgroundType === "IMAGE" ? undefined : textOf(backgroundColor);
    style.backgroundColor = backgroundOf(color || "#ffffff", backgroundFill);
  }
  style.height = slide.autoHeight ? "auto" : pixels(slide.height);
  style.width = pixels(slide.width);
};

/** One slider on the page. */
class Slideshow {
  #index = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #dots: HTMLElement[];
  readonly #engagement: Engagement;
  readonly #modal: Modal;
  readonly #next: HTMLElement;
  readonly #previous: HTMLElement;
  readonly #slides: Slide[];
  readonly #strip: HTMLElement;
  readonly #tools: EngagementTools;
  #snooze: HTMLElement | undefined;
  constructor(tools: EngagementTools, engagement: Engagement) {
    const { finish, host, modals, reporter } = tools;
    const { content } = engagement;
    this.#tools = tools;
    this.#engagement = engagement;
    const navigation = this.#navigation;
    let offset = 0;
    this.#slides = listOf(content.carouselSlideList)
      .map((item) => fieldsOf(item))
      .toSorted((first, last) => Number(first.sequence) - Number(last.sequence))
      .map((fields) => {
        const place = { id: String(fields.id), sequence: fields.sequence };
        const element = box("aptr-slide");
        element.id = `slide${place.id}`;
        element.setAttribute("aria-hidden", "true");
        const html = textOf(fields.html);
        if (html) {
          element.append(
            trackedContent(html, engagement, reporter, host.settings, place)
          );
        }
        paintSlide(element, fields);
        const slide = { element, fields, isMeasured: false, offset, place };
        offset += Number(fields.width);
        return slide;
      });
    this.#strip = box(
      "aptr-slides-container",
      ...this.#slides.map(({ element }) => element)
    );
    this.#strip.style.width = pixels(offset);
    this.#previous = arrowButton("left", navigation.arrowType);
    this.#next = arrowButton("right", navigation.arrowType);
    this.#dots = this.#slides.map(() => {
      const dot = box("aptr-slideshow-dot");
      dot.style.borderColor = String(navigation.backgroundColor);
      return dot;
    });
    const frame = box(
      "aptr-carousel-engagement",
      this.#strip,
      box("aptr-arrows-container", this.#previous, this.#next),
      box("aptr-slideshow-dots-container", ...this.#dots)
    );
    this.#modal = modals.open({
      content: frame,
      isKept: reporter.desktop.isOn,
      onClosed: () => {
        host.settings.root.classList.add("apt-vex");
        reporter.closed(engagement, reporter.isCompleted(engagement));
      },
      onClosing: () => finish(type),
    });
    host.run.signal.addEventListener("abort", () => clearTimeout(this.#timer), {
      once: true,
    });
    this.#dress(frame, host.settings);
    this.#listen();
    if (host.settings.is("clientSideEngagementTracking")) {
      reporter.state(engagement, 1);
    }
    this.#show(0);
    if (reporter.desktop.isOn) {
      const { style } = this.#modal.content;
      style.position = "fixed";
      style.top = "0px";
      style.left = "0px";
    } else {
      placeInWindow(this.#modal.content, "center", "center");
    }
    for (const { element, fields } of this.#slides) {
      announceLinks(element, engagement, host.hub, host.signal, {
        stepId: fields.id,
        stepName: fields.name,
      });
    }
    reporter.drawn(engagement, this.#modal.content.getBoundingClientRect());
  }
  get #navigation() {
    return fieldsOf(this.#engagement.content.carouselNavigation);
  }
  get #isCyclic() {
    return Boolean(this.#engagement.content.cyclic);
  }
  #dress(frame: HTMLElement, settings: Settings) {
    const { content } = this.#engagement;
    const { content: popup, overlay, root } = this.#modal;
    const layer = String(content.zindex || content.zIndex || highest);
    root.setAttribute("aria-live", "polite");
    popup.classList.add(
      "apt-carousel-popup",
      "px-engagement-wrapper-slider",
      "px-engagement-wrapper"
    );
    popup.dataset.aptDisableSelector = "true";
    for (const element of [popup, root, overlay]) {
      element.style.zIndex = layer;
    }
    addStyles(popup, content, settings, {
      own: area,
      shared: ".px-engagement-wrapper",
    });
    for (const { fields } of this.#slides) {
      const css = textOf(fields.style);
      if (css) {
        const own = `${area} #slide${String(fields.id)}`;
        popup.append(styleElement(scopeCss(css, own, outerArea), settings));
      }
    }
    if (isPositive(content.borderRadius)) {
      frame.style.borderRadius = pixels(content.borderRadius);
      popup.style.borderRadius = pixels(content.borderRadius);
    }
    if (paintOverlay(this.#modal, content)) {
      const target = () =>
        this.#index === 0 && !this.#isCyclic ? this.#next : this.#previous;
      holdFocus(popup, target(), this.#modal.signal);
    }
    for (const button of [this.#previous, this.#next]) {
      const { arrowType, backgroundRadius } = this.#navigation;
      setIcon(button, arrowType, this.#navigation);
      button.style.borderRadius = backgroundRadius
        ? `${String(backgroundRadius)}%`
        : "0px";
    }
  }
  #listen() {
    const { content, signal } = this.#modal;
    const back = () => this.#go(-1);
    const forward = () => this.#go(1);
    const buttons = [
      { button: this.#previous, task: back },
      { button: this.#next, task: forward },
    ];
    for (const { button, task } of buttons) {
      button.addEventListener("click", task, { signal });
      keepFocusOn(button, signal, content);
      onEnter(button, task, signal);
    }
    pressWithEnter(signal);
    this.#previous.tabIndex = firstTab;
    let next = assignTabs(content, firstTab + 1);
    const snooze = this.#addSnooze();
    if (snooze) {
      snooze.tabIndex = next;
      next += 1;
    }
    this.#next.tabIndex = next;
    const mark = (isShown: boolean) => {
      for (const { element } of this.#slides) {
        if ((element.ariaHidden === "true") !== isShown) {
          element.classList.toggle("aptr-slide-show", isShown);
          element.classList.toggle("aptr-slide-hide", !isShown);
        }
      }
    };
    this.#strip.addEventListener("transitionstart", () => mark(true), {
      signal,
    });
    this.#strip.addEventListener("transitionend", () => mark(false), {
      signal,
    });
  }
  #addSnooze() {
    const { content } = this.#engagement;
    if (!canSnooze(this.#engagement, content.snoozeButton)) {
      return;
    }
    const { host, reporter } = this.#tools;
    const [first] = this.#slides;
    const { button, style } = createSnooze(
      fieldsOf(content.snoozeButton),
      host.settings,
      this.#modal.signal,
      () => {
        if (first) {
          reporter.snooze(this.#engagement, first.place);
        }
        this.#modal.close();
      }
    );
    this.#snooze = box("aptr-snooze-container", style, button);
    this.#dots[0]?.parentElement?.append(this.#snooze);
    return button;
  }
  close() {
    this.#modal.close();
  }
  #go(change: -1 | 1) {
    clearTimeout(this.#timer);
    const current = this.#slides[this.#index];
    this.#show(this.#index + change);
    current?.element.setAttribute("aria-hidden", "true");
    const isBeforeLast = this.#index === this.#slides.length - 2;
    if (change === -1 && !this.#isCyclic && isBeforeLast) {
      setIcon(this.#next, this.#navigation.arrowType, this.#navigation);
    }
  }
  #show(wanted: number) {
    const count = this.#slides.length;
    if (wanted >= count && !this.#isCyclic) {
      this.#modal.close();
      return;
    }
    this.#index = (wanted + count) % count;
    const slide = this.#slides[this.#index];
    if (!slide) {
      return;
    }
    const isLast = this.#index === count - 1;
    const last = fieldsOf(this.#navigation.lastSlideSettings);
    if (this.#snooze) {
      this.#snooze.style.display = this.#index === 0 ? "block" : "none";
    }
    if (!this.#isCyclic) {
      if (isLast && isPresent(last.checkmarkType)) {
        setIcon(this.#next, last.checkmarkType, last);
      }
      this.#previous.style.display = this.#index === 0 ? "none" : "";
    }
    this.#strip.style.transform = `translateX(${-slide.offset}px)`;
    slide.element.setAttribute("aria-hidden", "false");
    this.#resize(slide);
    this.#markDot();
    const { reporter } = this.#tools;
    reporter.step(this.#engagement, slide.place);
    if (isLast) {
      reporter.state(this.#engagement, 2);
    }
    reporter.desktop.resized(type, this.#engagement.id, this.#modal.content, {
      ...slide.fields,
      isAutoHeight: slide.fields.autoHeight,
    });
    const { interval } = this.#engagement.content;
    if (isPositive(interval) && (this.#isCyclic || !isLast)) {
      this.#timer = setTimeout(
        () => this.#show(this.#index + 1),
        Number(interval) * second
      );
    }
  }
  #resize(slide: Slide) {
    const { element, fields } = slide;
    const { style } = this.#modal.content;
    const frame = this.#strip.parentElement;
    style.backgroundColor = "transparent";
    if (isPositive(fields.width)) {
      style.width = pixels(fields.width);
    }
    let height = isPositive(fields.height) ? pixels(fields.height) : "";
    if (fields.autoHeight) {
      ({ height } = window.getComputedStyle(element));
      if (!slide.isMeasured) {
        const dots = this.#dots[0]?.parentElement;
        const extra = dots ? window.getComputedStyle(dots).height : "0";
        height = pixels(lengthOf(height) + lengthOf(extra));
        element.style.height = height;
        slide.isMeasured = true;
      }
    }
    if (height && frame) {
      frame.style.height = height;
      style.height = height;
    }
  }
  #markDot() {
    const color = String(this.#navigation.backgroundColor || "#ffffff");
    for (const [index, dot] of this.#dots.entries()) {
      const isActive = index === this.#index;
      dot.classList.toggle("aptr-slideshow-active", isActive);
      dot.style.backgroundColor = isActive ? "transparent" : color;
      if (isActive) {
        dot.style.borderColor = color;
      }
    }
  }
}

/** Shows a set of slides in the middle of the window. */
export const createSlider = (tools: EngagementTools): Presenter => {
  let current: Slideshow | undefined;
  return {
    close() {
      current?.close();
    },
    show(engagement) {
      current = new Slideshow(tools, engagement);
    },
  };
};
