import { textOf } from "@ownside/core/values";

import { createList } from "./kit.js";
import type { Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { avatar } from "./people-view.js";
import { previewOf, shorten } from "./stream.js";

const noticeLength = 112;

/** New messages above the button. */
export const createNotices = (kit: Kit, model: Model): View => {
  const { button, make } = kit;
  const element = make("div", { "aria-live": "polite", class: "notices" });
  const sync = createList(element);
  return {
    element,
    update() {
      sync(
        model.notices.map((notice) => ({
          create: () => {
            const { message } = notice;
            const person = model.people.get(message.createdBy ?? "");
            const open = make(
              "button",
              { class: "open", type: "button" },
              avatar(kit, person?.label ?? "", person?.image),
              make(
                "span",
                { class: "about" },
                make("strong", {}, person?.label ?? ""),
                make("span", {}, shorten(previewOf(message), noticeLength))
              )
            );
            open.addEventListener("click", () => model.openNotice(notice));
            return make(
              "div",
              { class: "notice" },
              open,
              button("Close", () => model.dismissNotice(notice), {
                class: "icon close",
                icon: "close",
              })
            );
          },
          key: notice.message.id,
        }))
      );
    },
  };
};

/** The button that opens the messenger. */
export const createLauncher = (kit: Kit, model: Model): View => {
  const { button, make } = kit;
  const { launcher } = model;
  const element = make("div", { class: "launcher" });
  const label = textOf(launcher.miniChatLabel) || "Chat";
  let shown = "";
  return {
    element,
    update() {
      const kind = model.campaign()?.kind;
      const isSmall =
        launcher.type === "minimal" ||
        model.isHidden ||
        kind === "survey" ||
        kind === "announcement";
      const count = model.unreadCount();
      const key = `${model.isLauncherShown()}:${isSmall}:${count}`;
      if (key === shown) {
        return;
      }
      shown = key;
      element.hidden = !model.isLauncherShown();
      element.className = isSmall ? "launcher small" : "launcher";
      const badge =
        count > 0
          ? make(
              "span",
              { "aria-label": `${count} unread`, class: "badge" },
              String(count)
            )
          : "";
      const opener = button(isSmall ? label : "Open chat", () => model.open(), {
        class: isSmall ? "open" : "icon open",
        icon: isSmall ? undefined : "chat",
      });
      opener.append(badge);
      element.replaceChildren(
        isSmall || model.screen.device !== "desktop"
          ? ""
          : button("Hide", () => model.hide(true), { class: "hide" }),
        opener
      );
    },
  };
};
