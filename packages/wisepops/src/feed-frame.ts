import { element } from "@ownside/widget/dom";
import { deepActiveElement, focusableIn } from "@ownside/widget/focus";
import type { Scope } from "@ownside/widget/scope";

import { createDelay } from "./delay.js";
import { defaultTitle } from "./feed-list.js";
import { createScrollbar } from "./feed-scrollbar.js";
import type { Scrollbar } from "./feed-scrollbar.js";
import { isNarrow } from "./page.js";
import type { FeedSettings } from "./site.js";

const gap = 12;
const width = 400;
const tallest = 500;
const transition = 300;
const announcement = 1000;
const resize = "animating-height";

/** Put the panel next to the bell, on the side with more room. */
const placeAt = (bell: HTMLElement) => {
  const {
    bottom,
    height,
    left,
    top,
    width: size,
  } = bell.getBoundingClientRect();
  const { innerHeight, innerWidth } = window;
  const isLeft = left + size / 2 < innerWidth / 2;
  const isTop = top + height / 2 < innerHeight / 2;
  const wanted = isLeft ? left : left + size - width;
  let across = wanted;
  if (wanted + width > innerWidth) {
    across = Math.max(gap, innerWidth - width - gap);
  }
  if (wanted < gap) {
    across = gap;
  }
  return {
    corner: `${isTop ? "top" : "bottom"}-${isLeft ? "left" : "right"}`,
    style: {
      bottom: isTop ? "" : `${innerHeight - top + gap}px`,
      left: `${across}px`,
      top: isTop ? `${bottom + gap}px` : "",
    },
  };
};

export interface FrameEvents {
  /** The panel is hidden and can go back to the list. */
  onClosed: () => void;
  onOpen: () => void;
}
interface Parts {
  bells: HTMLElement[];
  scope: Scope;
  settings: FeedSettings;
}

/** The window of the feed: where it is, when it is open and how views change. */
export const createFrame = ({ bells, scope, settings }: Parts) => {
  const content = element("div", { class: "feed-panel__content" });
  const live = element("div", {
    "aria-atomic": "true",
    "aria-live": "polite",
    class: "visually-hidden",
    role: "status",
  });
  const panel = element(
    "div",
    {
      "aria-label": settings.feed_title || defaultTitle,
      class: "feed-panel",
      role: "dialog",
      tabindex: -1,
    },
    content,
    live
  );
  let [bell] = bells;
  let opener: HTMLElement | undefined;
  let isOpen = false;
  let wasOpen = false;
  let events: FrameEvents | undefined;
  let moving = false;
  let resizing = false;
  let corner = "";
  let frame = 0;
  let scrollbar: Scrollbar | undefined;
  const silence = createDelay(scope);
  const setScrollbar = (view?: HTMLElement) => {
    scrollbar?.dispose();
    scrollbar = view && createScrollbar(view, panel);
  };
  scope.add(() => setScrollbar());
  const draw = () => {
    const states = [isOpen ? "open" : "", corner, resizing ? resize : ""];
    panel.className = [
      "feed-panel",
      ...states.filter(Boolean).map((state) => `feed-panel--${state}`),
    ].join(" ");
  };
  const place = () => {
    if (!bell) {
      return;
    }
    const next = placeAt(bell);
    ({ corner } = next);
    draw();
    Object.assign(panel.style, next.style);
  };
  const setOpen = (open: boolean) => {
    isOpen = open;
    draw();
    for (const node of bells) {
      node.classList.toggle("wisp--open", open);
      node.setAttribute("aria-expanded", String(open));
    }
    cancelAnimationFrame(frame);
  };
  const close = () => {
    if (!isOpen) {
      return;
    }
    setOpen(false);
    const returnTo = opener;
    opener = undefined;
    const active = deepActiveElement();
    const ours =
      !active ||
      active === document.body ||
      bells.some((node) => node === active) ||
      panel.contains(active);
    if (returnTo?.isConnected && ours) {
      returnTo.focus();
    }
  };
  const open = (from: HTMLElement) => {
    opener = from;
    bell = from;
    wasOpen = true;
    place();
    setOpen(true);
    frame = requestAnimationFrame(() => panel.focus());
    events?.onOpen();
  };
  const toggle = (node: HTMLElement, event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isOpen) {
      close();
    } else {
      open(node);
    }
  };
  for (const node of bells) {
    scope.listen(node, "click", (event) => toggle(node, event));
    scope.listen(node, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        toggle(node, event);
      }
    });
  }
  const follow = () => {
    if (isOpen) {
      place();
    }
  };
  scope.listen(window, "resize", follow);
  scope.listen(window, "scroll", follow, { capture: true });
  scope.listen(document, "click", (event) => {
    const path = event.composedPath();
    if (
      isOpen &&
      !path.includes(panel) &&
      !bells.some((node) => path.includes(node))
    ) {
      close();
    }
  });
  /** Tab past an end of the panel closes it. */
  scope.listen(document, "keydown", (event) => {
    const active = deepActiveElement();
    if (
      !isOpen ||
      event.key !== "Tab" ||
      event.defaultPrevented ||
      !panel.contains(active)
    ) {
      return;
    }
    const nodes = focusableIn(panel);
    const index = active instanceof HTMLElement ? nodes.indexOf(active) : -1;
    if (event.shiftKey ? index <= 0 : index === nodes.length - 1) {
      event.preventDefault();
      close();
    }
  });
  scope.listen(panel, "transitionend", ({ target }) => {
    if (target === panel && wasOpen && !isOpen) {
      wasOpen = false;
      events?.onClosed();
    }
  });
  scope.add(() => {
    cancelAnimationFrame(frame);
    for (const node of bells) {
      node.classList.remove("wisp--open");
    }
  });
  place();
  return {
    announce(text: string) {
      silence.cancel();
      live.textContent = text;
      if (text) {
        silence.set(() => {
          live.textContent = "";
        }, announcement);
      }
    },
    close,
    follow(next: FrameEvents) {
      events = next;
    },
    /** Whether the focus is in the panel or on one of the bells. */
    hasFocus() {
      const active = deepActiveElement();
      return (
        panel.contains(active) || bells.some((node) => node.contains(active))
      );
    },
    isMoving: () => moving,
    isOpen: () => isOpen,
    panel,
    /** Slide from one view to the next one. */
    slide(
      next: HTMLElement,
      { from, to }: { from: "detail" | "list"; to: "detail" | "list" },
      done: () => void
    ) {
      const current = content.firstElementChild;
      const leave = `${from}-view--leave`;
      const enter = `${to}-view--enter`;
      moving = true;
      setScrollbar();
      if (!isNarrow()) {
        const height = panel.offsetHeight;
        next.classList.add("feed-panel--measuring");
        content.append(next);
        const wanted = Math.min(next.scrollHeight, tallest);
        next.classList.remove("feed-panel--measuring");
        resizing = true;
        draw();
        panel.style.height = `${height}px`;
        // Reading the size makes the browser start the change from here.
        panel.getBoundingClientRect();
        panel.style.height = `${wanted}px`;
      }
      current?.classList.add(leave, `${leave}-from`);
      next.classList.add(enter, `${enter}-from`);
      content.append(next);
      next.getBoundingClientRect();
      current?.classList.replace(`${leave}-from`, `${leave}-to`);
      next.classList.replace(`${enter}-from`, `${enter}-to`);
      scope.timeout(() => {
        moving = false;
        current?.remove();
        next.classList.remove(enter, `${enter}-to`);
        resizing = false;
        draw();
        panel.style.height = "";
        setScrollbar(next);
        done();
      }, transition);
    },
    /** Replace the view at once. */
    swap(next: HTMLElement) {
      content.replaceChildren(next);
      setScrollbar(next);
    },
  };
};
