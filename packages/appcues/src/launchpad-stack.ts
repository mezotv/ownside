import type { Page } from "./launchpad-page.js";
import { announce, openRoot } from "./launchpad-parts.js";
import { stackRules } from "./launchpad-styles.js";
import { node } from "./nodes.js";

type Direction = "backward" | "forward";
interface Motion {
  duration: number;
  easing: string;
  enter: string;
  frontIsEntering: boolean;
  /** The pages overlap for a part of the time, so the height moves in one part of it. */
  isStaged: boolean;
  leave: string;
}
interface Visit {
  opener: HTMLElement | null;
  page: Page;
  scrollTop: number;
  transition: string;
}

const push = {
  duration: 200,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  frontIsEntering: true,
  isStaged: true,
  leave: "fade-under",
};
const sheet = { duration: 400, isStaged: false };
const motions = new Map<string, Record<Direction, Motion>>([
  [
    "push",
    {
      backward: { ...push, enter: "fade-in-left" },
      forward: { ...push, enter: "fade-in-right" },
    },
  ],
  [
    "sheet",
    {
      backward: {
        ...sheet,
        easing: "cubic-bezier(0.7, 0, 0.57, 0.55)",
        enter: "sheet-under",
        frontIsEntering: false,
        leave: "slide-out-bottom",
      },
      forward: {
        ...sheet,
        easing: "cubic-bezier(0.15, 1.03, 0.8, 1.03)",
        enter: "slide-in-bottom",
        frontIsEntering: true,
        leave: "sheet-under",
      },
    },
  ],
]);
const stagedShare = 0.6;
const heightTiming = (
  { duration, easing, isStaged }: Motion,
  grows: boolean
): KeyframeAnimationOptions => {
  const staged = duration * stagedShare;
  return {
    delay: isStaged && !grows ? duration - staged : 0,
    duration: isStaged ? staged : duration,
    easing,
    fill: "both",
  };
};
const native = "button, a[href], input, textarea, select";
const shift = (page: HTMLElement, distance: number) => {
  page.style.transform = distance ? `translateY(${-distance}px)` : "";
};
const focusQuietly = (target: HTMLElement | null) =>
  target?.focus({ preventScroll: true });

/** Pages of a launchpad. One is visible, and the visitor can go back through the others. */
export const createStack = (): CustomElementConstructor =>
  class extends HTMLElement {
    #pages: Page[] = [];
    #current: Page | undefined;
    #history: Visit[] = [];
    #isMoving = false;
    #height: Animation | undefined;
    #wanted: Page | string | undefined;
    #frame = node("div", { class: "pages" });
    #listening = new AbortController();

    connectedCallback() {
      const slot = document.createElement("slot");
      slot.addEventListener("slotchange", () => this.readPages(slot));
      this.#frame.replaceChildren(slot);
      openRoot(this, stackRules).replaceChildren(this.#frame);
      this.toggleAttribute("pages-ready", true);
      this.#listening = new AbortController();
      const { signal } = this.#listening;
      const options = { capture: true, signal };
      this.addEventListener("click", (event) => this.follow(event), options);
      this.addEventListener(
        "keydown",
        (event) => {
          const { altKey, ctrlKey, isComposing, key, metaKey, repeat } = event;
          const isOther = altKey || ctrlKey || isComposing || metaKey || repeat;
          const isNative =
            event.target instanceof Element && event.target.closest(native);
          if ((key === "Enter" || key === " ") && !isOther && !isNative) {
            this.follow(event);
          }
        },
        options
      );
    }

    disconnectedCallback() {
      this.#listening.abort();
    }

    readPages(slot: HTMLSlotElement) {
      // The links of the content only work once there are pages to open.
      for (const link of this.querySelectorAll(
        '[data-page-target][aria-disabled="true"]'
      )) {
        link.removeAttribute("aria-disabled");
        link.setAttribute("tabindex", "0");
      }
      // SAFETY: Elements with this name have the class that is defined above.
      this.#pages = slot
        .assignedElements({ flatten: true })
        .filter(({ localName }) => localName === "appcues-page") as Page[];
      this.#history = this.#history.filter(({ page }) =>
        this.#pages.includes(page)
      );
      const wanted = this.#wanted ? this.find(this.#wanted) : undefined;
      if (wanted) {
        this.show(wanted);
      } else if (!this.#current || !this.#pages.includes(this.#current)) {
        const later = this.#wanted;
        this.show(this.#pages[0]);
        this.#wanted = later;
      }
    }

    find(target: Page | string | null | undefined) {
      return this.#pages.find((page) => page === target || page.id === target);
    }

    follow(event: Event) {
      const { target } = event;
      if (this.hasAttribute("editing") || !(target instanceof Element)) {
        return;
      }
      if (target.closest("[data-page-back]")) {
        event.preventDefault();
        void this.back();
        return;
      }
      const opener = target.closest<HTMLElement>("[data-page-target]");
      const id = opener?.dataset.pageTarget;
      const page = id ? this.find(id) : undefined;
      if (page) {
        event.preventDefault();
        void this.open(page, { opener, transition: "push" });
      }
    }

    /** Show a page at once and forget the way to it. */
    show(target?: Page | string) {
      const page = this.find(target);
      this.#wanted = page ? undefined : target;
      if (!page) {
        return;
      }
      this.#history = [];
      this.#current = page;
      this.endMove();
      for (const item of this.#pages) {
        void item.change({ state: item === page ? "active" : "inactive" });
      }
    }

    endMove() {
      this.#height?.cancel();
      this.#height = undefined;
      this.removeAttribute("resizing");
      this.removeAttribute("transitioning");
    }

    async resize(page: Page, before: number, motion: Motion) {
      const after = page.getBoundingClientRect().height;
      if (
        before === after ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        return;
      }
      this.toggleAttribute("resizing", true);
      this.#height?.cancel();
      this.#height = this.#frame.animate(
        [{ height: `${before}px` }, { height: `${after}px` }],
        heightTiming(motion, after > before)
      );
      await Promise.allSettled([this.#height.finished]);
    }

    async move(from: Page, to: Page, transition: string, way: Direction) {
      const motion = (motions.get(transition) ?? motions.get("push"))?.[way];
      if (!motion) {
        return;
      }
      const { enter, frontIsEntering, leave } = motion;
      this.#isMoving = true;
      this.#current = to;
      const { height } = this.#frame.getBoundingClientRect();
      this.setAttribute("transitioning", transition);
      await Promise.all([
        to.change({
          animation: enter,
          front: frontIsEntering,
          state: "entering",
        }),
        from.change({
          animation: leave,
          front: !frontIsEntering,
          state: "leaving",
        }),
        this.resize(to, height, motion),
      ]);
      this.#isMoving = false;
      if (this.#current === to) {
        void to.change({ state: "active" });
        void from.change({ state: "inactive" });
        this.endMove();
      }
    }

    async open(
      target: Page | string | null,
      {
        opener = null,
        transition = "push",
      }: { opener?: HTMLElement | null; transition?: string } = {}
    ) {
      const from = this.#current;
      const to = this.find(target);
      if (this.#isMoving || !from || !to || from === to) {
        return;
      }
      const scroller = this.parentElement;
      const scrollTop = scroller?.scrollTop ?? 0;
      this.#history.push({ opener, page: from, scrollTop, transition });
      // Keep the old page where the visitor saw it while the new one starts at its top.
      shift(from, scrollTop);
      scroller?.scrollTo({ behavior: "instant", top: 0 });
      await this.move(from, to, transition, "forward");
      shift(from, 0);
      const heading = to.querySelector<HTMLElement>("[data-page-heading]");
      if (heading && this.#current === to) {
        announce(this, "page-opened", {
          id: to.id,
          text: heading.dataset.pageLabel ?? heading.textContent?.trim() ?? "",
        });
      }
      if (opener) {
        focusQuietly(heading);
      }
    }

    async back() {
      const from = this.#current;
      const visit = this.#isMoving || !from ? undefined : this.#history.pop();
      if (!from || !visit) {
        return;
      }
      const { opener, page, scrollTop, transition } = visit;
      const scroller = this.parentElement;
      shift(from, scroller?.scrollTop ?? 0);
      shift(page, scrollTop);
      scroller?.scrollTo({ behavior: "instant", top: 0 });
      await this.move(from, page, transition, "backward");
      shift(from, 0);
      shift(page, 0);
      if (this.#current === page) {
        scroller?.scrollTo({ behavior: "instant", top: scrollTop });
        focusQuietly(opener);
      }
    }
  };
