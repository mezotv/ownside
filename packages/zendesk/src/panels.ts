import { element } from "@ownside/widget/dom";

import type { Articles } from "./articles.js";
import type { Core } from "./core.js";
import type { Extensions } from "./extensions.js";
import type { Action, Conversation } from "./records.js";
import { drawArticle } from "./sheets.js";
import type { View } from "./view.js";

export interface PanelParts {
  articles: Articles;
  extensions: Extensions;
  view: () => View | undefined;
}
const isSecure = (address: string | undefined): address is string =>
  address !== undefined &&
  URL.canParse(address) &&
  new URL(address).protocol === "https:";

/** Show articles and the panels of the account over the conversation. */
export const createPanels = (core: Core, parts: PanelParts) => {
  const { analytics, events, labels } = core;
  const { articles, extensions, view } = parts;
  return {
    async article(id: string, locale: string | undefined) {
      const shown = element("div", { "aria-busy": "true" });
      let current = true;
      view()?.cover(shown, () => {
        current = false;
      });
      try {
        const article = await articles.load(id, locale);
        if (!current || core.signal.aborted) {
          return;
        }
        const payload = {
          articleId: article.id,
          articleTitle: article.title,
        };
        events.emit("articleClicked", payload);
        analytics.usage("articleClicked", { articleId: article.id });
        shown.replaceChildren(
          drawArticle(article, labels, core.locale(), () => {
            events.emit("articleBrowserClicked", { url: article.url });
          })
        );
      } catch {
        shown.replaceChildren(
          element("p", { role: "status" }, labels.articleMissing)
        );
      }
      shown.removeAttribute("aria-busy");
    },
    /** Show a page of the account in a frame. */
    panel(
      conversation: Conversation,
      messageId: string,
      action: Action,
      launchType: "automatical" | "click"
    ) {
      const { size, url } = action;
      const current = view();
      if (!current || !isSecure(url)) {
        return;
      }
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, core.signal]);
      const heading = element("h3", {}, action.label);
      const frame = element("iframe", {
        class: "panel-frame",
        "data-size": size,
        src: url,
        title: action.label,
      });
      const payload = { conversation: { id: conversation.id }, url };
      extensions.attach(
        frame,
        {
          conversation,
          messageId,
          onClose: () => view()?.uncover(),
          onTitle: (title) => {
            heading.textContent = title;
          },
          url,
        },
        signal
      );
      frame.addEventListener(
        "load",
        () => events.emit("conversationExtensionDisplayed", payload),
        { once: true, signal }
      );
      events.emit("conversationExtensionOpened", payload);
      analytics.usage("extensionLaunched", {
        launchType,
        size,
        valueType: "ConversationExtension",
      });
      current.cover(
        element("div", { class: "extension" }, heading, frame),
        () => controller.abort()
      );
    },
  };
};
export type Panels = ReturnType<typeof createPanels>;
