import { every } from "@ownside/core/client";

import type { Guide } from "./guide-types.js";

const checkDelay = 500;
const unseenClass = "pendo-unseen-announcement";
const eventMark = "data-pendo-announcement-send-seen-event";

interface AnnouncementsOptions {
  /** The module on the page, while its announcements show. */
  element: () => HTMLElement | undefined;
  find: (id: string | undefined) => Guide | undefined;
  onSeen: (guide: Guide, wasNew: boolean) => void;
  signal: AbortSignal;
}
/** Announcements count as seen once they scroll into view. */
export const watchAnnouncements = ({
  element,
  find,
  onSeen,
  signal,
}: AnnouncementsOptions) => {
  let stop: (() => void) | undefined;
  const check = () => {
    const list = element()?.querySelector('ol[id^="pendo-list"]');
    const items = [...(list?.querySelectorAll<HTMLElement>("li") ?? [])];
    const last = items.at(-1);
    if (!list || !last) {
      stop?.();
      stop = undefined;
      return;
    }
    const view = list.getBoundingClientRect();
    const isAtEnd =
      last.getBoundingClientRect().bottom - 30 < view.top + view.height;
    for (const item of items) {
      const isNew = item.classList.contains(unseenClass);
      if (isNew || item.hasAttribute(eventMark)) {
        const depth = item.getBoundingClientRect().top - view.top;
        const guide = find(item.dataset.pendoAnnouncementGuideId);
        if ((depth > (view.height * 2) / 3 && !isAtEnd) || !guide) {
          return;
        }
        if (isNew) {
          item.classList.remove(unseenClass);
          const dot = item.querySelector<HTMLElement>(
            ".pendo-unread-announcement-mini-bubble"
          );
          if (dot) {
            Object.assign(dot.style, {
              opacity: "0",
              transition: "visibility 0s 2s, opacity 2s linear",
              visibility: "hidden",
            });
          }
        }
        item.removeAttribute(eventMark);
        onSeen(guide, isNew);
      }
    }
  };
  return {
    /** Check for as long as the module shows. */
    start() {
      stop ??= every(signal, checkDelay, check);
    },
  };
};
