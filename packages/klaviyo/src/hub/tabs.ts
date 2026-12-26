import { element } from "@ownside/widget/dom";

import type { Hub } from "./context.js";
import { drawIcon } from "./icons.js";
import type { IconName } from "./icons.js";
import { box } from "./parts.js";

export interface Tab {
  icon: IconName;
  isChat?: boolean;
  label: string;
  path: string;
}

/** The pages that the visitor can reach at any time. */
export const listTabs = (hub: Hub, isChatOnly: boolean): Tab[] => {
  const { say, session, settings } = hub;
  const chat = (path: string): Tab => ({
    icon: "chat",
    isChat: true,
    label: say("customerHub.tabs.chat"),
    path,
  });
  if (isChatOnly) {
    return [chat("/chat")];
  }
  const { hasFaq, isPersonal } = settings;
  const tabs: Tab[] = [];
  if (isPersonal) {
    tabs.push({
      icon: "home",
      label: say("customerHub.tabs.forYou"),
      path: "/",
    });
  }
  if (settings.can("orders")) {
    tabs.push({
      icon: "box",
      label: say("customerHub.tabs.orders"),
      path: "/orders",
    });
    if (settings.hasCartIn("hub")) {
      tabs.push({ icon: "cart", label: "Cart", path: "/cart" });
    }
  }
  if (settings.showsChatTo(session.standing)) {
    tabs.push(chat(hasFaq ? "/faq" : "/chat"));
  } else if (hasFaq) {
    tabs.push({
      icon: "chat",
      label: say("customerHub.tabs.faq"),
      path: "/faq",
    });
  }
  tabs.push({
    icon: "person",
    label: say("customerHub.tabs.profile"),
    path: "/profile",
  });
  return tabs;
};

export const activeTab = (tabs: readonly Tab[], path: string) =>
  tabs.find(
    (tab) =>
      tab.path === path || (tab.isChat && ["/chat", "/faq"].includes(path))
  );

const nameOf = (path: string) =>
  path === "/" ? "For You" : `${path.charAt(1).toUpperCase()}${path.slice(2)}`;

export const buildTabs = (
  hub: Hub,
  tabs: readonly Tab[],
  path: string,
  { hasNews, signal }: { hasNews: () => boolean; signal: AbortSignal }
) => {
  const { navType } = hub.settings.section("layout");
  const isIcons = !navType || navType === "icons";
  const active = activeTab(tabs, path);
  const buttons = tabs.map((tab) => {
    const isActive = tab === active;
    const button = element(
      "button",
      {
        "aria-label": tab.label,
        "aria-selected": String(isActive),
        class: `kl-hub-tab${isActive ? " kl-hub-tab--active" : ""} kl-hub-button kl-hub-button-tertiary`,
        role: "tab",
        tabindex: isActive ? 0 : -1,
        type: "button",
      },
      isIcons
        ? drawIcon(tab.icon, 24, isActive)
        : element("span", {}, tab.label),
      tab.isChat && hasNews()
        ? element("span", { class: "k-badge" })
        : undefined
    );
    button.addEventListener("click", () => {
      if (tab.path !== path) {
        hub.reporter.track(`Customer Hub Clicked ${nameOf(tab.path)} Tab`, {});
        hub.go(tab.path);
      }
    });
    return button;
  });
  const list = element(
    "div",
    { class: "kl-hub-tabs__tablist", role: "tablist" },
    ...buttons
  );
  list.addEventListener("keydown", ({ key }) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[key];
    const place = buttons.findIndex((button) => button.matches(":focus"));
    if (step && place !== -1) {
      buttons.at((place + step) % buttons.length)?.focus();
    }
  });
  const wrapper = box("kl-hub-tabs kl-hub-navigation-tabs", list);
  if (!isIcons && active) {
    const mark = box("kl-hub-tabs__indicator");
    const place = () => {
      const button = buttons[tabs.indexOf(active)];
      if (button) {
        mark.style.setProperty("left", `${button.offsetLeft}px`);
        mark.style.setProperty("width", `${button.offsetWidth}px`);
      }
    };
    wrapper.prepend(mark);
    const observer = new ResizeObserver(place);
    observer.observe(list);
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }
  return box(
    `k-bar kl-hub-surface-content${isIcons ? " k-icons" : ""}`,
    wrapper
  );
};
