import { listOf, parseValue } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

import { forScreen } from "./feed-bell.js";
import type { FeedNotification } from "./feed-model.js";
import type { FeedReports } from "./feed-reports.js";
import type { FeedSettings } from "./site.js";

export const badgeColor = "#d32f26";
const key = "attention-v2";
export const attentionNames = {
  cooldown: `wisepops-cooldown-${key}`,
  pages: `wisepops-pv-cooldown-${key}`,
  seen: "wisepops-prev-notifs-v2",
  uses: `wisepops-uses-${key}`,
};
const cooldown = 10_000;
const maxUses = 2;
const pagesBetween = 6;
const animationTime = 2000;

export const unreadCount = (notifications: FeedNotification[]) =>
  notifications.filter(({ isControlGroup, seen }) => !seen && !isControlGroup)
    .length;

/** Whether an unread notification was not there on the last page. */
const hasNews = (notifications: FeedNotification[]) => {
  const before = listOf(
    parseValue(sessionStorage.getItem(attentionNames.seen))
  );
  const unread = notifications
    .filter(({ seen }) => !seen)
    .map(({ campaignId }) => campaignId);
  if (unread.every((id) => before.includes(id))) {
    return false;
  }
  sessionStorage.setItem(attentionNames.seen, JSON.stringify(unread));
  return true;
};

interface Parts {
  bells: HTMLElement[];
  pageviews: () => number;
  reports: FeedReports;
  scope: Scope;
  settings: FeedSettings;
}

/** Show the number of unread notifications on the bells and in the title. */
export const createBadges = ({
  bells,
  pageviews,
  reports,
  scope,
  settings,
}: Parts) => {
  let title: string | undefined;
  const setTitle = (count: number) => {
    title ??= document.title;
    document.title = count ? `(${count}) ${title}` : title;
  };
  /** Animate new badges, but only now and then. */
  const attention = (notifications: FeedNotification[]) => {
    const last = Number(sessionStorage.getItem(attentionNames.cooldown));
    if (!settings.attention_alert_enabled || Date.now() <= last + cooldown) {
      return;
    }
    sessionStorage.setItem(attentionNames.cooldown, String(Date.now()));
    const uses = Number(sessionStorage.getItem(attentionNames.uses) ?? maxUses);
    sessionStorage.setItem(attentionNames.uses, String(uses));
    const page = sessionStorage.getItem(attentionNames.pages);
    const rested = page === null || pageviews() - Number(page) >= pagesBetween;
    if (uses <= 0 || !(hasNews(notifications) || rested)) {
      return;
    }
    let counted = false;
    return (badge: HTMLElement, unread: number) => {
      badge.classList.add("attention_alert");
      if (!counted) {
        counted = true;
        sessionStorage.setItem(attentionNames.pages, String(pageviews()));
        sessionStorage.setItem(attentionNames.uses, String(uses - 1));
      }
      reports.animated(unread);
      scope.timeout(
        () => badge.classList.remove("attention_alert"),
        animationTime
      );
    };
  };
  const decorate = (badge: HTMLElement, top: number, right: number) => {
    badge.style.top = `${top}px`;
    badge.style.right = `${right}px`;
    badge.style.background = settings.widget_count_background ?? badgeColor;
  };
  const createBadge = (index: number) => {
    const badge = element("div", {
      class: "wisp_count",
      id: `wisp_count_${index}`,
      role: "status",
    });
    decorate(
      badge,
      forScreen(
        settings.widget_count_top,
        settings.widget_count_top_mobile,
        -2
      ),
      forScreen(
        settings.widget_count_right,
        settings.widget_count_right_mobile,
        -2
      )
    );
    badge.style.color = settings.widget_count_text_color ?? "#ffffff";
    return badge;
  };
  const clear = () => {
    for (const badge of document.querySelectorAll(".wisp_count")) {
      badge.remove();
    }
    if (title !== undefined) {
      document.title = title;
      title = undefined;
    }
  };
  for (const bell of bells) {
    scope.listen(bell, "click", clear);
  }
  scope.add(clear);
  return {
    clear,
    show(notifications: FeedNotification[]) {
      clear();
      const unread = unreadCount(notifications);
      if (!unread) {
        return;
      }
      const animate = attention(notifications);
      for (const [index, bell] of bells.entries()) {
        const badge = createBadge(index);
        badge.append(
          element("span", { role: "presentation" }, String(unread)),
          element(
            "span",
            {
              class: "wisp_screen_reader_only",
              id: `wisp-count-label-${index}`,
            },
            `unread notification${unread > 1 ? "s" : ""}`
          )
        );
        bell.setAttribute("aria-labelledby", badge.id);
        animate?.(badge, unread);
        bell.append(badge);
      }
      for (const extra of document.querySelectorAll(".wisp_extra_count")) {
        const badge = element("div", { class: "wisp_count" }, String(unread));
        decorate(
          badge,
          settings.widget_extra_count_top ?? -8,
          settings.widget_extra_count_right ?? -8
        );
        animate?.(badge, unread);
        extra.append(badge);
      }
      if (settings.title_count) {
        setTitle(unread);
      }
    },
  };
};
export type Badges = ReturnType<typeof createBadges>;
