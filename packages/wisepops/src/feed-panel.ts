import { deepActiveElement } from "@ownside/widget/focus";

import type { FeedActions, FeedParts } from "./feed-actions.js";
import type { Badges } from "./feed-badge.js";
import { unreadCount } from "./feed-badge.js";
import { createDetailView } from "./feed-detail.js";
import { createFrame } from "./feed-frame.js";
import { createListView } from "./feed-list.js";
import type { FeedNotification } from "./feed-model.js";
import { showAsRead } from "./feed-teaser.js";
import { isNarrow } from "./page.js";

interface Parts extends FeedParts {
  badges: Badges;
  bells: HTMLElement[];
}

interface PanelActions extends FeedActions {
  listView: () => HTMLElement;
  settle: () => void;
  showList: () => void;
}

/** The panel with the list of notifications and the opened one. */
export const createPanel = ({ badges, bells, ...parts }: Parts) => {
  const { reports, scope, settings } = parts;
  let notifications: FeedNotification[] = [];
  let loaded = false;
  let mobile = isNarrow();
  /** The opened notification, or undefined for the list. */
  let selected: number | undefined;
  /** What a transition is going to show. */
  let refresh = false;

  const frame = createFrame({ bells, scope, settings });
  const { panel } = frame;
  const entry = (index: number) =>
    panel.querySelector(`[data-index="${index}"]`);
  /** Move the focus only when the visitor did not put it somewhere else. */
  const focusAfter = (find: () => HTMLElement | null) => {
    frame.announce("");
    const active = deepActiveElement();
    if (frame.isOpen() && (active === panel || !panel.contains(active))) {
      (find() ?? panel).focus();
    }
  };
  const control = (position: number) =>
    entry(position)?.querySelector<HTMLElement>(
      "a[href], button:not(:disabled)"
    );
  const actions: PanelActions = {
    ...parts,
    announce: frame.announce,
    back() {
      const previous = selected;
      if (previous === undefined || frame.isMoving()) {
        return;
      }
      selected = undefined;
      frame.slide(actions.listView(), { from: "detail", to: "list" }, () => {
        actions.settle();
        focusAfter(
          () => entry(previous)?.querySelector<HTMLElement>(".teaser") ?? null
        );
      });
    },
    close: frame.close,
    complete(notification, index, payload = null) {
      if (!notification.completed) {
        notification.completed = true;
        reports.completed(notification, index, payload);
      }
    },
    hide(index) {
      notifications = notifications.filter((_, position) => position !== index);
      actions.showList();
      (control(index) ?? control(index - 1) ?? panel).focus();
    },
    listView: () => createListView({ loaded, mobile, notifications }, actions),
    markClicked(notification, index) {
      if (!notification.clicked) {
        reports.clicked(notification, index);
        notification.clicked = true;
        showAsRead(entry(index));
      }
    },
    open(index) {
      const notification = notifications[index];
      if (!notification || frame.isMoving()) {
        return;
      }
      actions.markClicked(notification, index);
      selected = index;
      const view = createDetailView(notification, { actions, index });
      frame.slide(view, { from: "list", to: "detail" }, () => {
        actions.settle();
        focusAfter(() => view);
      });
    },
    settle() {
      if (refresh) {
        refresh = false;
        if (selected === undefined) {
          actions.showList();
        }
      }
    },
    showList() {
      if (frame.isMoving()) {
        refresh = true;
        return;
      }
      selected = undefined;
      frame.swap(actions.listView());
    },
  };
  frame.follow({
    onClosed: actions.showList,
    onOpen() {
      badges.clear();
      reports.opened(notifications.length, unreadCount(notifications));
      for (const [index, notification] of notifications.entries()) {
        reports.saw(notification, index);
        notification.seen = true;
      }
    },
  });
  scope.listen(document, "keydown", (event) => {
    const { altKey, ctrlKey, defaultPrevented, key, shiftKey } = event;
    if (
      key !== "Escape" ||
      altKey ||
      ctrlKey ||
      shiftKey ||
      defaultPrevented ||
      !frame.isOpen() ||
      !frame.hasFocus()
    ) {
      return;
    }
    if (selected === undefined) {
      frame.close();
    } else {
      actions.back();
    }
  });
  scope.listen(window, "resize", () => {
    if (mobile !== isNarrow()) {
      mobile = isNarrow();
      if (selected === undefined) {
        actions.showList();
      }
    }
  });
  actions.showList();
  return {
    panel,
    update(next: FeedNotification[]) {
      const opened =
        selected === undefined ? undefined : notifications[selected];
      notifications = next;
      loaded = true;
      if (selected === undefined) {
        actions.showList();
        return;
      }
      const current = next[selected];
      if (current?.campaignId !== opened?.campaignId && !frame.isMoving()) {
        // Another notification took this place, so the old view is out of date.
        if (current) {
          frame.swap(createDetailView(current, { actions, index: selected }));
        } else {
          actions.showList();
        }
      }
    },
  };
};
export type FeedPanel = ReturnType<typeof createPanel>;
