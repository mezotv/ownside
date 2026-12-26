import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { presenceText, queuePlace } from "./announcements.js";
import { isInlineWidget, renderWidget } from "./frame-view.js";
import { renderLink, renderPermission, renderSignIn } from "./link-view.js";
import { renderMarkdown } from "./markdown.js";
import {
  isImage,
  renderFile,
  renderPicture,
  renderVideo,
} from "./media-view.js";
import { isRated } from "./messages.js";
import type { ContentOf, ContentType, Message } from "./messages.js";
import { renderRating } from "./rating-view.js";
import type { Redaction } from "./redaction.js";
import {
  failure,
  renderOptions,
  renderReplies,
  renderReview,
} from "./replies-view.js";
import type { Draft } from "./replies-view.js";
import { isAnswered, senderName } from "./state.js";
import { avatar, hidden } from "./ui.js";
import type { Ui } from "./ui.js";

/** These stand on their own instead of joining the messages around them. */
const separate = new Set<ContentType>([
  "local_notification_permission",
  "presence",
  "quick_replies",
]);
/** These have no line that names the sender. */
const unnamed = new Set<ContentType>([
  "csat",
  "options_message",
  "presence",
  "queue_bot_block",
  "quick_replies",
]);

const joins = ({ content }: Message) =>
  !separate.has(content.type) &&
  !(content.type === "widget" && isInlineWidget(content));
export const isGrouped = (message: Message, before: Message | undefined) =>
  before !== undefined &&
  before.sender === message.sender &&
  joins(before) &&
  joins(message);

export interface RowOptions {
  draft: Draft;
  /** The first message of a group names the sender. */
  first: boolean;
  message: Message;
  redact: Redaction;
}

const isRich = (message: Message) => {
  const { content } = message;
  return (
    content.type === "quick_replies" &&
    !content.multiple &&
    content.replies.some(
      ({ card }) => card?.image || card?.description || card?.link
    )
  );
};

/** Whether a message is part of the conversation on the screen. */
export const isShown = ({ engine }: Ui, message: Message) => {
  const { state } = engine;
  const { content } = message;
  const isPast =
    message.conversation !== undefined &&
    state.conversation !== undefined &&
    message.conversation !== state.conversation;
  if (content.type === "presence") {
    return presenceText(engine.context, message) !== undefined;
  }
  if (content.type === "quick_replies") {
    return !isAnswered(engine.context, message) || isRich(message);
  }
  if (content.type === "csat") {
    return isRated(content) || (!isPast && !state.ended);
  }
  return true;
};

const presence = (ui: Ui, message: Message): Child[] => {
  const notice = presenceText(ui.engine.context, message);
  const isArrival =
    message.content.type === "presence" &&
    message.content.event === "agent_arrival";
  return [
    isArrival ? avatar(ui, message.agent, "medium") : undefined,
    element("div", { class: isArrival ? "strong" : "" }, notice?.title),
    notice?.detail ? " " : undefined,
    notice?.detail
      ? element("div", { class: "detail" }, notice.detail)
      : undefined,
  ];
};

const optionsOf = (ui: Ui, message: Message) => {
  const { context, state } = ui.engine;
  const { content } = message;
  if (content.type !== "options_message") {
    return;
  }
  const given = state.answers.get(message.key);
  const { all } = context.transcript;
  const later = all.slice(all.indexOf(message) + 1);
  const isPast =
    message.conversation !== undefined &&
    state.conversation !== message.conversation;
  // After a new page load only the text that the visitor sent is left.
  const chosen =
    given?.[0] ??
    content.options.find(({ id }) =>
      later.some(({ body, sender }) => sender === "user" && body === id)
    )?.id;
  return renderOptions(ui, message, content, {
    chosen,
    disabled:
      isAnswered(context, message) ||
      chosen !== undefined ||
      isPast ||
      state.outage === "down",
  });
};

const renderAttachment = (
  ui: Ui,
  body: string,
  content: ContentOf<"downloadable">
): Child[] => {
  const { name, url } = content;
  const caption = content.caption ?? body;
  return [
    isImage(content)
      ? renderPicture(ui, { alt: name, name, url })
      : renderFile(ui, content),
    caption && caption !== name
      ? element("div", { class: "text", dir: "auto" }, caption)
      : undefined,
  ];
};

const contentOf = (ui: Ui, options: RowOptions): Child[] => {
  const { message, redact } = options;
  const { body, content, sender } = message;
  const { engine } = ui;
  const { context } = engine;
  switch (content.type) {
    case "csat": {
      return renderRating(ui, message, content);
    }
    case "downloadable": {
      return renderAttachment(ui, body, content);
    }
    case "link": {
      return renderLink(ui, message, content);
    }
    case "local_notification_permission": {
      return renderPermission(ui, message);
    }
    case "options_message": {
      return [optionsOf(ui, message)];
    }
    case "picture": {
      return [renderPicture(ui, { alt: content.altText, url: content.url })];
    }
    case "presence": {
      return presence(ui, message);
    }
    case "queue_bot_block": {
      const parts = [queuePlace(context, content), content.message];
      return [element("span", {}, `⏳ ${parts.filter(Boolean).join(" ")}`)];
    }
    case "quick_replies": {
      return renderReplies(ui, {
        content,
        disabled: isAnswered(context, message),
        draft: options.draft,
        message,
      });
    }
    case "sign_in": {
      return renderSignIn(ui, content);
    }
    case "surfaceable_list_selection": {
      return [element("div", { dir: "auto" }, content.prompt)];
    }
    case "video": {
      return [renderVideo(ui, content)];
    }
    case "widget": {
      return renderWidget(ui, message, content);
    }
    default: {
      return sender === "user"
        ? [
            element(
              "div",
              { class: "text", dir: "auto" },
              redact(body, message.spoken)
            ),
          ]
        : [
            element(
              "div",
              { class: "prose", dir: "auto" },
              ...renderMarkdown(body)
            ),
          ];
    }
  }
};

const kinds = new Map<ContentType, string>([
  ["csat", "full"],
  ["options_message", "full"],
  ["presence", "presence"],
  ["quick_replies", "full"],
]);

/** Build the row of a message. */
export const renderRow = (ui: Ui, options: RowOptions): Child[] => {
  const { first, message } = options;
  const { content, sender } = message;
  const { engine, text } = ui;
  const isVisitor = sender === "user";
  const isNamed = first && !unnamed.has(content.type);
  const agent = sender === "agent" ? message.agent : undefined;
  const name = isVisitor ? text("YOU") : senderName(engine.context, agent);
  const hasAvatar = !isVisitor && !kinds.has(content.type);
  const face = first ? avatar(ui, agent) : element("span", { class: "gap" });
  return [
    isNamed ? hidden(`${text("MESSAGE_FROM", { name })}: `) : undefined,
    hasAvatar ? face : undefined,
    element(
      "div",
      { class: "content" },
      ...contentOf(ui, options),
      message.reviewable && sender === "bot"
        ? renderReview(ui, message)
        : undefined
    ),
    ...(message.status === "failed" ? failure(ui, message) : []),
  ];
};

export const rowClass = ({
  first,
  message,
}: Pick<RowOptions, "first" | "message">) =>
  [
    "row",
    message.sender === "user" ? "visitor" : "helper",
    first ? "first" : "",
    kinds.get(message.content.type) ?? "",
  ]
    .filter(Boolean)
    .join(" ");
