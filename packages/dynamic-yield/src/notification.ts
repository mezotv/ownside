import { later } from "@ownside/core/client";

import { closeButton, onPress } from "./overlay.js";
import type { Popup } from "./overlay.js";
import { queryValue } from "./urls.js";

const corners = [
  ["bottom", "right"],
  ["bottom", "left"],
  ["top", "right"],
  ["top", "left"],
] as const;
const exitTime = 230;
/** Without a duration, notifications close at once. */
const defaultDuration = 0;
const part = (className: string) => {
  const element = document.createElement("div");
  element.className = className;
  return element;
};
const slide = (element: HTMLElement, duration: number, open: boolean) => {
  const height = `${element.scrollHeight}px`;
  element.style.overflow = "hidden";
  const animation = element.animate(
    { height: open ? ["0px", height] : [height, "0px"] },
    { duration }
  );
  animation.addEventListener("finish", () => {
    element.style.overflow = "";
  });
};

/** Notifications of campaigns, in a corner or across the whole page. */
export const createNotifications = (signal: AbortSignal) => {
  const places = new Map<string, HTMLElement>();
  const bars = new Map<string, () => void>();
  const placeFor = (key: string, create: () => HTMLElement) => {
    const known = places.get(key);
    if (known?.isConnected) {
      return known;
    }
    const place = create();
    places.set(key, place);
    document.body.append(place);
    signal.addEventListener("abort", () => place.remove());
    return place;
  };

  const showBar = (id: string, element: HTMLElement, options: Popup) => {
    bars.get(id)?.();
    const ending = new AbortController();
    const life = AbortSignal.any([signal, ending.signal]);
    const bar = part("dy_full_width_notification_instance");
    bars.set(id, () => {
      ending.abort();
      bar.remove();
    });
    const remove = () => {
      ending.abort();
      bars.delete(id);
      bar.classList.add("dy_notification_instance_will_exit_bottom");
      options.onClosed?.();
      setTimeout(() => bar.remove(), exitTime);
    };
    if (options.closing === 1) {
      const button = closeButton("dy-full-width-notifications-close");
      onPress(button, life, remove);
      bar.append(button);
    }
    bar.append(element);
    if (options.duration && options.duration !== -1) {
      later(life, options.duration, remove);
    }
    placeFor("bar", () =>
      part("dy_full_width_notifications_container dy_bottom_notification")
    ).append(bar);
    bar.classList.add(
      "dy_notification_instance_active",
      "dy_notification_from_bottom"
    );
    return remove;
  };

  const showCorner = (element: HTMLElement, options: Popup) => {
    const {
      closing = 0,
      duration = defaultDuration,
      hideDuration = 200,
      position = 0,
      showDuration = 200,
    } = options;
    const ending = new AbortController();
    const life = AbortSignal.any([signal, ending.signal]);
    const [vertical, horizontal] = corners[position] ?? corners[2];
    const wrapper = part("dynotifyjs-wrapper");
    wrapper.setAttribute("role", "status");
    wrapper.setAttribute("aria-live", "polite");
    const arrow = part("dynotifyjs-arrow");
    const container = part("dynotifyjs-container");
    const frame = part("dynotifyjs-dy-notify-base dynotifyjs-dy-notify-error");
    frame.style.boxShadow = "0px 2px 4px 0px rgba(0,0,0,0.1)";
    const content = part("clearfix");
    const button = closeButton("dy-lb-close");
    button.style.overflow = "visible";
    const title = part("dy-notify-title");
    title.dataset.dynotifyHtml = "title";
    const holder = part("");
    holder.append(element);
    title.append(holder);
    content.append(button, title);
    frame.append(content);
    container.append(frame);
    wrapper.append(arrow, container);

    let hidden = false;
    const hide = () => {
      if (hidden) {
        return;
      }
      hidden = true;
      ending.abort();
      container.style.pointerEvents = "none";
      if (options.hideAnimation === 2) {
        slide(container, hideDuration, false);
      } else {
        container.style.transition = `opacity ${hideDuration / 1000}s`;
        container.style.opacity = "0";
      }
      setTimeout(() => {
        container.style.display = "none";
        if (options.removeOnClose) {
          wrapper.remove();
        }
      }, hideDuration);
    };
    if (closing === 0) {
      button.style.display = "none";
    } else {
      onPress(button, life, () => {
        options.onClosed?.();
        hide();
      });
    }
    if (closing === 0 || closing === 2) {
      wrapper.addEventListener("click", hide, { signal: life });
    }
    placeFor(`${vertical}|${horizontal}`, () => {
      const corner = part("dynotifyjs-corner");
      corner.style[vertical] = "0px";
      corner.style[horizontal] = "0px";
      return corner;
    }).prepend(wrapper);
    container.style.display = "block";
    container.style.pointerEvents = "auto";
    if (options.showAnimation === 2) {
      slide(container, showDuration, true);
    } else {
      container.style.opacity = "0";
      container.style.transition = `opacity ${showDuration / 1000}s`;
      requestAnimationFrame(() => {
        container.style.opacity = "1";
      });
    }
    if (duration >= 0) {
      later(life, duration, hide);
    }
    return hide;
  };

  return {
    show(
      id: string,
      element: HTMLElement,
      options: Popup,
      opened: (hide: () => void) => void
    ) {
      if (queryValue("_dy_page_action_start")) {
        return;
      }
      if ((options.position ?? 0) > 5) {
        opened(showBar(id, element, options));
      } else {
        later(signal, options.delay ?? 0, () =>
          opened(showCorner(element, options))
        );
      }
    },
  };
};
export type Notifications = ReturnType<typeof createNotifications>;
