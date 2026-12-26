import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf, rowsOf, unreadConversations } from "./data.js";
import type { Data } from "./data.js";
import type { Services } from "./services.js";
import { button } from "./ui.js";

export type Tab = "help" | "home" | "messages" | "news" | "tasks" | "tickets";
const tabs = new Set<string>([
  "help",
  "home",
  "messages",
  "news",
  "tasks",
  "tickets",
] satisfies Tab[]);
export const isTab = (type: string): type is Tab => tabs.has(type);

const newChecklist = 2;
/** Tabs of the workspace. Some are only there when they have something to show. */
export const tabsOf = ({ checklists, ping, tickets }: Data) => {
  const config = fieldsOf(ping.open_config);
  const empty = new Set([
    ...(checklists.length || config.user_has_received_checklists === true
      ? []
      : ["tasks"]),
    ...(config.user_has_live_newsfeed === true ? [] : ["news"]),
    ...(tickets.length || config.user_has_tickets === true ? [] : ["tickets"]),
  ]);
  return rowsOf(config.spaces).filter(({ type }) => {
    const name = idOf(type);
    return isTab(name) && !empty.has(name);
  });
};

/** What is new in a tab. News and tickets get a dot instead of a number. */
export const newIn = (data: Data, tab: Tab) => {
  const user = fieldsOf(data.ping.user);
  switch (tab) {
    case "messages": {
      return { count: unreadConversations(data).length, dot: false };
    }
    case "news": {
      return { count: 0, dot: Boolean(numberOf(user.unread_news_items_count)) };
    }
    case "tasks": {
      const found = data.checklists.filter(
        ({ status }) => status === newChecklist
      );
      return { count: found.length, dot: false };
    }
    case "tickets": {
      const dot =
        Boolean(numberOf(user.unread_tickets_count)) ||
        data.tickets.some(({ read }) => read === false);
      return { count: 0, dot };
    }
    default: {
      return { count: 0, dot: false };
    }
  }
};

/** Draw the tabs of the messenger. A single tab needs no way to others. */
export const drawTabs = (
  { data, labels, metrics }: Services,
  active: Tab,
  open: (tab: Tab) => void
) => {
  const spaces = tabsOf(data).flatMap(({ label, type: value }) => {
    const type = idOf(value);
    return isTab(type) ? [{ text: textOf(label) ?? type, type }] : [];
  });
  if (spaces.length < 2) {
    return [];
  }
  return [
    element(
      "nav",
      { "aria-label": textOf(data.app.name), class: "tabs" },
      ...spaces.map(({ text, type }) => {
        const { count, dot } = newIn(data, type);
        const node = button(
          text,
          () => {
            if (type !== active) {
              metrics.add(["clicked", type, "messenger", type]);
              open(type);
            }
          },
          "tab",
          count ? `${text}, ${labels.unread(count)}` : undefined
        );
        if (count || dot) {
          node.append(
            element(
              "span",
              { "aria-hidden": "true", class: "count" },
              count > 99 ? "99+" : String(count || "")
            )
          );
        }
        if (type === active) {
          node.setAttribute("aria-current", "page");
        }
        return node;
      })
    ),
  ];
};
