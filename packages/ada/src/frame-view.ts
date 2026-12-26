import { element } from "@ownside/widget/dom";
import { createScope } from "@ownside/widget/scope";

import { readFrameMessage } from "./frame-messages.js";
import { icon } from "./icons.js";
import type { ContentOf, Message } from "./messages.js";
import { openOverlay } from "./overlay-view.js";
import { linkFor } from "./parse.js";
import { action, setText, status } from "./ui.js";
import type { Ui } from "./ui.js";

const patience = 15_000;
const closeRequest = JSON.stringify({ message: "ADA_CLOSE_WIDGET_EVENT" });
/** Widgets are pages of the account. They run without access to the shop. */
const sandbox =
  "allow-downloads allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts";

const webAddress = (url: string) => {
  if (!URL.canParse(url)) {
    return;
  }
  const parsed = new URL(url);
  return parsed.protocol === "https:" ? parsed : undefined;
};

/** Show an article without leaving the chat. */
export const openArticle = (ui: Ui, content: ContentOf<"link">) => {
  const { scope, text } = ui;
  const page = webAddress(content.url);
  if (!page) {
    return;
  }
  const address = page.href;
  page.searchParams.set("referrer", "ada");
  const title = content.title || content.linkText;
  const notice = status(text("LOADING"), "frame-notice");
  const frame = element("iframe", {
    referrerpolicy: "strict-origin-when-cross-origin",
    sandbox,
    src: page.href,
    title,
  });
  const stop = scope.timeout(
    () => setText(notice, text("SOMETHING_WENT_WRONG")),
    patience
  );
  frame.addEventListener("load", () => {
    stop();
    notice.remove();
  });
  const overlay = openOverlay(
    ui,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    { className: "frame-dialog", dismiss: () => close(), label: title },
    element(
      "div",
      { class: "frame-bar" },
      element("span", { class: "strong" }, title),
      element(
        "a",
        {
          "aria-label": text("OPEN_IN_NEW_TAB"),
          class: "round",
          href: address,
          rel: "noopener noreferrer",
          target: "_blank",
        },
        icon("external")
      ),
      action({
        className: "round",
        icon: "close",
        label: text("CLOSE"),
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        onClick: () => close(),
      })
    ),
    element("div", { class: "frame-body" }, notice, frame)
  );
  const close = () => {
    stop();
    overlay.close();
  };
};

interface WidgetHooks {
  closed?: (() => void) | undefined;
  inactive?: (() => void) | undefined;
}

/** A widget of the account in a frame, with the messages that it exchanges. */
const createWidgetFrame = (
  ui: Ui,
  content: ContentOf<"widget">,
  hooks: WidgetHooks
) => {
  const { text } = ui;
  const page = webAddress(content.url);
  const scope = createScope();
  const notice = status(text("LOADING_WIDGET"), "frame-notice");
  const node = element("div", { class: "frame-body widget" }, notice);
  const fail = () => setText(notice, text("WIDGET_LOAD_FAILED"));
  let overrides = false;
  if (!page) {
    fail();
    return { askToClose: () => false, dispose: () => scope.dispose(), node };
  }
  const frame = element("iframe", {
    allow: "camera; microphone",
    sandbox,
    src: page.href,
    title: content.name || content.label || content.linkText,
  });
  node.append(frame);
  const stop = scope.timeout(fail, patience);
  frame.addEventListener("load", () => {
    stop();
    notice.remove();
  });
  scope.listen(window, "message", (event) => {
    if (event.source !== frame.contentWindow || event.origin !== page.origin) {
      return;
    }
    const message = readFrameMessage(event.data);
    switch (message?.type) {
      case "close": {
        hooks.closed?.();
        break;
      }
      case "height": {
        frame.style.height = `${message.height}px`;
        break;
      }
      case "inactive": {
        overrides = false;
        hooks.inactive?.();
        break;
      }
      case "link": {
        const url = linkFor(message.url, ui.engine.context.account.protocols);
        if (url) {
          window.open(url, "_blank", "noopener,noreferrer");
        }
        break;
      }
      case "override": {
        overrides = true;
        break;
      }
      default: {
        break;
      }
    }
  });
  return {
    /** Some widgets want to finish something first. They only get one chance. */
    askToClose() {
      const asks = overrides;
      overrides = false;
      if (asks) {
        frame.contentWindow?.postMessage(closeRequest, page.origin);
      }
      return asks;
    },
    dispose: () => scope.dispose(),
    node,
  };
};

const lengths = { button: 20, text: 60 };
const shorten = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;

const openWidget = (ui: Ui, content: ContentOf<"widget">) => {
  const { text } = ui;
  const button = action(
    {
      className: "button plain",
      focus: "leave",
      onClick() {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        if (!widget.askToClose()) {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          close();
        }
      },
    },
    text("CANCEL")
  );
  const widget = createWidgetFrame(ui, content, {
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    closed: () => close(),
    inactive: () => setText(button, text("RETURN_TO_CHAT")),
  });
  const overlay = openOverlay(
    ui,
    {
      className: "frame-dialog",
      label: content.label || content.linkText || text("WIDGET"),
    },
    widget.node,
    button
  );
  const close = () => {
    widget.dispose();
    overlay.close();
  };
};

export const isInlineWidget = ({ inline, name }: ContentOf<"widget">) =>
  inline || name.toLowerCase().includes("carousel");

export const renderWidget = (
  ui: Ui,
  { body }: Message,
  content: ContentOf<"widget">
) => {
  const { label, linkText, subtext } = content;
  if (isInlineWidget(content)) {
    const widget = createWidgetFrame(ui, content, {});
    ui.scope.add(widget.dispose);
    return [widget.node];
  }
  const name = subtext.trim() || linkText.trim() || label;
  return [
    body ? element("p", { dir: "auto" }, body) : undefined,
    linkText
      ? element("p", { dir: "auto" }, shorten(linkText, lengths.text))
      : undefined,
    action(
      {
        className: "button outlined",
        disabled: webAddress(content.url) === undefined,
        onClick: () => openWidget(ui, content),
      },
      shorten(name, lengths.button)
    ),
  ];
};
