import type { LabelKey } from "./english.js";
import { plainText } from "./markdown.js";
import type { ContentOf, Message, QuickReply } from "./messages.js";
import { senderName } from "./state.js";
import type { Context } from "./state.js";

const presences = new Map<string, LabelKey>(
  Object.entries({
    agent_arrival: "AGENT_CONNECTED",
    agent_depart: "AGENT_DEPART",
    agent_file_request: "AGENT_FILE_REQUEST",
    agent_file_request_cancelled: "AGENT_FILE_REQUEST_CANCELLED",
    agent_file_transfer_failure: "AGENT_FILE_TRANSFER_FAILURE",
    agent_file_transfer_success: "AGENT_FILE_TRANSFER_SUCCESS",
    agent_snoozed: "AGENT_SNOOZED",
    chatter_about_to_time_out: "CHATTER_ABOUT_TO_TIME_OUT_HEADER",
    chatter_idle_time_out: "CHATTER_IDLE_TIME_OUT",
    chatter_secret_sent: "CHATTER_SECRET_SENT",
    chatter_time_out_imminent: "CHATTER_ABOUT_TO_TIME_OUT_HEADER",
    chatter_timed_out: "CHATTER_TIMED_OUT",
    conversation_ended: "YOU_ENDED_CHAT",
    conversation_timeout: "CHAT_TIMEOUT",
    live_chat_disconnected: "LIVE_CHAT_DISCONNECTED",
    live_chat_end: "LIVE_CHAT_END",
    queue_cap_exceeded: "QUEUE_CAP_EXCEEDED",
    signed_in: "SIGNED_IN",
    signed_out: "SIGNED_OUT",
  } satisfies Record<string, LabelKey>)
);
const details = new Map<string, LabelKey>(
  Object.entries({
    agent_arrival: "AGENT_ARRIVAL",
    chatter_about_to_time_out: "CHATTER_ABOUT_TO_TIME_OUT_BODY",
    chatter_time_out_imminent: "CHATTER_TIME_OUT_IMMINENT_BODY",
  } satisfies Record<string, LabelKey>)
);

/** The notice for a presence event. Unknown events show their own text. */
export const presenceText = ({ labels }: Context, message: Message) => {
  const event =
    message.content.type === "presence" ? message.content.event : "";
  const values = { agent_name: message.agent?.name ?? "" };
  const title = presences.get(event);
  if (!title) {
    return message.body ? { title: message.body } : undefined;
  }
  const detail = details.get(event);
  const named = event !== "agent_arrival" || message.agent !== undefined;
  return {
    detail: detail && named ? labels.text(detail, values) : undefined,
    title: labels.text(title, values),
  };
};

export const queueText = (
  { labels }: Context,
  amount: number | undefined,
  unit: "people" | "time" = "people"
) => {
  if (!amount) {
    return labels.text("QUEUE_GENERIC");
  }
  if (unit === "time") {
    return labels.text("QUEUE_TIME", { amount });
  }
  return labels.text(
    amount > 1 ? "QUEUE_POSITION_PLURAL" : "QUEUE_POSITION_SINGULAR",
    { amount }
  );
};

const spoken = (...parts: (string | undefined)[]) => {
  let text = "";
  for (const part of parts) {
    const next = part?.trim();
    if (next) {
      const pause = /[.!?:]$/u.test(text) ? " " : ". ";
      text = text ? text + pause + next : next;
    }
  }
  return text;
};

const shownReplies = 5;
/** Long lists of plain replies start with the first few. */
export const splitReplies = (
  { account }: Context,
  content: ContentOf<"quick_replies">,
  expanded = false
) => {
  const replies = content.replies.filter((reply) => !reply.control);
  const controls = content.replies.filter((reply) => reply.control);
  const plain = replies.every(
    (reply) => reply.buttonType === "accepted_value" && !reply.card
  );
  const all =
    expanded ||
    !plain ||
    content.multiple ||
    (content.showAll ?? account.showAllReplies) ||
    replies.length <= shownReplies;
  return {
    controls,
    hidden: !all,
    shown: all ? replies : replies.slice(0, shownReplies),
  };
};

const replyText = (reply: QuickReply) =>
  reply.card ? spoken(reply.card.title, reply.card.description) : reply.label;

const repliesText = (context: Context, content: ContentOf<"quick_replies">) => {
  const { labels } = context;
  const { controls, hidden, shown } = splitReplies(context, content);
  const spokenReplies = shown.map(replyText);
  if (hidden) {
    spokenReplies.push(labels.text("MORE_OPTIONS"));
  }
  const actions = [
    ...spokenReplies,
    ...controls.map((reply) => reply.label),
  ].join(", ");
  return actions && labels.text("QUICK_REPLIES", { actions });
};
export const queuePlace = (
  context: Context,
  { message, position }: ContentOf<"queue_bot_block">
) =>
  position === undefined && message ? undefined : queueText(context, position);

const linkText = (content: ContentOf<"link">) =>
  spoken(
    content.title || content.linkText,
    content.description,
    content.title && content.linkText
  );
const widgetText = ({ label, linkText: words, subtext }: ContentOf<"widget">) =>
  spoken(words, subtext) || label;

const contentText = (context: Context, message: Message) => {
  const { labels } = context;
  const { body, content } = message;
  const text = message.sender === "user" ? body : plainText(body);
  switch (content.type) {
    case "csat": {
      return labels.text("RATE_YOUR_CHAT");
    }
    case "downloadable": {
      return spoken(
        content.caption ?? text,
        labels.text("FILE", { name: content.name })
      );
    }
    case "link": {
      return spoken(text, linkText(content));
    }
    case "options_message": {
      const options = content.options
        .map((option) => spoken(option.label, option.description))
        .join(", ");
      return spoken(text, labels.text("OPTIONS", { options }));
    }
    case "picture": {
      return spoken(text, content.altText || labels.text("IMAGE"));
    }
    case "presence": {
      const notice = presenceText(context, message);
      return spoken(notice?.title, notice?.detail);
    }
    case "queue_bot_block": {
      return spoken(queuePlace(context, content), content.message);
    }
    case "quick_replies": {
      return spoken(text, repliesText(context, content));
    }
    case "sign_in": {
      return spoken(content.lead, content.label || labels.text("SIGN_IN"));
    }
    case "surfaceable_list_selection": {
      const options = content.items.join(", ");
      return spoken(content.prompt, labels.text("OPTIONS", { options }));
    }
    case "video": {
      return spoken(text, content.altText || labels.text("VIDEO"));
    }
    case "widget": {
      return spoken(text, widgetText(content));
    }
    default: {
      return text;
    }
  }
};

export const announcementOf = (context: Context, message: Message) => {
  const text = contentText(context, message);
  if (!text || message.content.type === "presence") {
    return text;
  }
  const name =
    message.sender === "user"
      ? context.labels.text("YOU")
      : senderName(
          context,
          message.sender === "agent" ? message.agent : undefined
        );
  return `${name}: ${text}`;
};

/** Tell screen readers about the message at the end, once. */
export const announceLast = (context: Context) => {
  const { state, transcript } = context;
  const last = transcript.all.at(-1);
  if (last && last.key !== state.announced) {
    state.announced = last.key;
    state.announcement = announcementOf(context, last) || state.announcement;
  }
};
