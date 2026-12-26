import { element, iconButton } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import type { App } from "./app.js";
import { button } from "./controls.js";
import { keys } from "./storage.js";

const openNotice = (app: App) => {
  const { features, storage, texts } = app;
  const title = texts.app("privacyNoticeTitle");
  const close = iconButton("close", texts.app("close"));
  const sheet = element(
    "section",
    { "aria-label": title, class: "drawer", role: "dialog" },
    element("div", { class: "drawer-head" }, element("h3", {}, title), close),
    features.assistant()
      ? element("p", {}, texts.app("privacyNoticeAiBody"))
      : undefined,
    element(
      "div",
      {},
      renderContent({
        type: "html",
        value: texts.app("privacyPolicyDisclaimer"),
      })
    ),
    button(texts.app("privacyNoticeConfirmLabel"), "primary", () => {
      storage.set(keys.privacy, "true");
      sheet.remove();
    })
  );
  close.addEventListener("click", () => sheet.remove());
  app.chat.messages.element.parentElement?.parentElement?.append(sheet);
  close.focus();
};

/** The line below the input that opens the privacy text of the account. */
export const createPrivacyNotice = (current: () => App) => {
  const link = button("", "privacy", () => openNotice(current()));
  link.hidden = true;
  return {
    draw(offered: boolean) {
      const { account, chat, features, settings, texts } = current();
      if (!link.isConnected) {
        chat.composer.element.after(link);
      }
      const assistant = features.assistant();
      link.hidden = !(
        offered &&
        (assistant ||
          settings.privacyRequired ||
          account.preferences.privacyNotice)
      );
      const policy = texts.app("privacyNoticePrivacyLabel");
      link.textContent = assistant
        ? `${texts.app("privacyNoticeAiLabel")} • ${policy}`
        : policy;
    },
  };
};
