import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { openArticle } from "./frame-view.js";
import { icon } from "./icons.js";
import { renderMarkdown } from "./markdown.js";
import type { ContentOf, Message } from "./messages.js";
import { linkFor } from "./parse.js";
import { action } from "./ui.js";
import type { Ui } from "./ui.js";

/** A form or page that opens in its own small window. */
const windowButton = (
  ui: Ui,
  message: Message,
  content: ContentOf<"link">,
  url: string | undefined
) => {
  const { height, width } = content.window ?? { height: 600, width: 480 };
  return [
    element("div", { dir: "auto" }, content.title),
    action(
      {
        className: "button outlined",
        disabled: url === undefined,
        onClick() {
          ui.engine.links.follow(message, content);
          window.open(
            url,
            "_blank",
            `noopener,noreferrer,height=${height},width=${width}`
          );
        },
      },
      content.linkText
    ),
  ];
};

export const renderLink = (
  ui: Ui,
  message: Message,
  content: ContentOf<"link">
): Child[] => {
  const { engine, text } = ui;
  const {
    articleId,
    description,
    icon: picture,
    linkText,
    newWindow,
    title,
  } = content;
  const url = linkFor(content.url, engine.context.account.protocols);
  if (content.window) {
    return windowButton(ui, message, content, url);
  }
  const opensTab = newWindow && !articleId;
  const lines = [
    picture
      ? element("img", { alt: "", class: "link-icon", src: picture })
      : undefined,
    title ? element("span", { class: "strong line" }, title) : undefined,
    " ",
    description
      ? element("span", { class: "small line" }, description)
      : undefined,
    " ",
    element(
      "span",
      { class: "link" },
      linkText || (title ? "" : content.url),
      icon("external")
    ),
    opensTab
      ? element("span", { class: "sr" }, ` ${text("LINK_OPENS_IN_NEW_TAB")}`)
      : undefined,
  ];
  if (!url) {
    return [element("div", { class: "link-card" }, ...lines)];
  }
  const node = element(
    "a",
    {
      class: "link-card",
      href: url,
      rel: "noopener noreferrer",
      target: opensTab || articleId ? "_blank" : "_self",
    },
    ...lines
  );
  // Our own check allows the schemes that the account lists.
  node.setAttribute("href", url);
  node.addEventListener("click", (event) => {
    engine.links.follow(message, content);
    const wantsTab = event.metaKey || event.ctrlKey || event.shiftKey;
    if (articleId && !wantsTab) {
      event.preventDefault();
      openArticle(ui, content);
    }
  });
  return [
    element(
      "div",
      { "aria-label": title || linkText, class: "group", role: "group" },
      node
    ),
  ];
};

export const renderSignIn = (
  { engine, text }: Ui,
  { expired, label, lead, url }: ContentOf<"sign_in">
): Child[] => {
  const address = linkFor(url, engine.context.account.protocols);
  return [
    lead ? element("div", { dir: "auto" }, lead) : undefined,
    expired
      ? undefined
      : action(
          {
            className: "button outlined",
            disabled: address === undefined,
            onClick: () => window.open(address, "_blank", "noopener"),
          },
          label || text("SIGN_IN")
        ),
  ];
};

/** Ask whether the browser may show new messages. */
export const renderPermission = (ui: Ui, message: Message): Child[] => {
  const { engine, refresh, text } = ui;
  const { notifications } = engine;
  const texts = renderMarkdown(
    message.body || text("NOTIFICATION_PROMPT_BLURB_WEB")
  );
  if (notifications.permission !== "default") {
    const isAllowed = notifications.permission === "granted";
    return [
      ...texts,
      element(
        "p",
        { class: "small" },
        text(isAllowed ? "NOTIFICATIONS_ENABLED" : "NOTIFICATIONS_DISABLED")
      ),
    ];
  }
  const ask = async () => {
    await notifications.request();
    refresh();
  };
  return [
    ...texts,
    action(
      { className: "button outlined", onClick: () => ask() },
      text("NOTIFICATIONS_ENABLE")
    ),
  ];
};
