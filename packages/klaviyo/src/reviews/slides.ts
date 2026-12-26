import { element } from "@ownside/widget/dom";

import { iconControl } from "./parts.js";

/** Follow a row of slides that the visitor can also scroll or swipe. */
export const createSlides = (
  slides: readonly HTMLElement[],
  signal: AbortSignal
) => {
  const wrapper = element("div", { class: "swiper-wrapper" }, ...slides);
  const node = element(
    "div",
    { class: "swiper swiper-horizontal swiper-css-mode" },
    wrapper
  );
  const listeners = new Set<() => void>();
  const step = () => {
    const [first, second] = slides;
    return first && second ? second.offsetLeft - first.offsetLeft : 0;
  };
  const read = () => {
    const width = step();
    return width > 0 ? Math.round(wrapper.scrollLeft / width) : 0;
  };
  const isAtEnd = () =>
    wrapper.scrollLeft + wrapper.clientWidth >= wrapper.scrollWidth - 1;
  const go = (index: number, isSmooth = true) => {
    wrapper.scrollTo({
      behavior: isSmooth ? "smooth" : "instant",
      left: step() * Math.min(slides.length - 1, Math.max(0, index)),
    });
  };
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  wrapper.addEventListener("scroll", notify, { passive: true, signal });
  const observer = new ResizeObserver(notify);
  observer.observe(wrapper);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return {
    /** Let two buttons move the slides. They fade where there is nothing more. */
    connect(previous: HTMLButtonElement, next: HTMLButtonElement) {
      previous.addEventListener("click", () => go(read() - 1));
      next.addEventListener("click", () => go(read() + 1));
      const update = () => {
        for (const { control, isOff } of [
          { control: previous, isOff: wrapper.scrollLeft <= 1 },
          { control: next, isOff: isAtEnd() },
        ]) {
          control.classList.toggle("swiper-button-disabled", isOff);
          control.setAttribute("aria-disabled", String(isOff));
        }
      };
      listeners.add(update);
      update();
    },
    go,
    node,
    observe(listener: (index: number) => void) {
      listeners.add(() => listener(read()));
    },
  };
};

export const slide = (...children: Node[]) =>
  element("div", { class: "swiper-slide" }, ...children);

export const arrows = (previous: string, next: string) => ({
  next: iconControl("right", "kl_reviews__carousel__next_button", next),
  previous: iconControl("left", "kl_reviews__carousel__prev_button", previous),
});
