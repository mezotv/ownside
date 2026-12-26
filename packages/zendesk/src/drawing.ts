import type {
  ChatMessage,
  MessageAction,
  MessageField,
} from "@ownside/widget/chat";

import type { ZendeskLabels } from "./labels.js";
import type { Action, Message, Question } from "./records.js";
import type { LiveAnswer } from "./streams.js";

/** Seconds of silence after which the conversation shows the time again. */
export const silence = 900;
export const actionNames = {
  retry: "retry",
  sources: "sources",
  submit: "choice:",
} as const;

export interface DrawingOptions {
  labels: ZendeskLabels;
  /** Quick replies disappear once the conversation goes on. */
  last: boolean;
  /** The question of a form that the visitor answers now. */
  question?: number | undefined;
  answer?: string | undefined;
  error?: string | undefined;
  sources: "button" | "bulletedList" | "numberedList";
  hideAvatar: boolean;
}

const actionFor = ({ id, label, type, url }: Action): MessageAction => ({
  id,
  label,
  ...(type === "link" && url && { url }),
});
const fieldFor = (
  { label, options, type }: Question,
  drawing: DrawingOptions,
  final: boolean
): Pick<ChatMessage, "actions" | "field"> => {
  const { labels } = drawing;
  if (type === "select") {
    return {
      actions: options.map((option) => ({
        id: `${actionNames.submit}${option.name}`,
        label: option.label,
      })),
    };
  }
  const field: MessageField = {
    name: type,
    placeholder: label,
    submitLabel: final ? labels.sendForm : labels.next,
    type,
    value: drawing.answer ?? "",
    ...(drawing.error && { error: drawing.error }),
  };
  return { field };
};
const contentOf = (message: Message): ChatMessage["content"] => {
  if (message.answers.length) {
    return {
      type: "text",
      value: message.answers
        .map(({ label, value }) => `${label}: ${value}`)
        .join("\n"),
    };
  }
  if (message.html && !message.mine) {
    return { images: true, type: "html", value: message.html };
  }
  return message.text ? { type: "text", value: message.text } : undefined;
};
const sourcesOf = (
  { references }: Message,
  { labels, sources }: DrawingOptions
): ChatMessage["actions"] => {
  if (!references.length) {
    return [];
  }
  return sources === "button"
    ? [{ id: actionNames.sources, label: labels.sources }]
    : references.map(({ title, url }, index) => ({
        id: `${actionNames.sources}:${index}`,
        label: sources === "numberedList" ? `${index + 1}. ${title}` : title,
        ...(url && { url }),
      }));
};

const extrasOf = (
  { place, state }: Message,
  labels: ZendeskLabels
): MessageAction[] => [
  ...(place
    ? [
        {
          id: "place",
          label: labels.showOnMap,
          url: `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}`,
        },
      ]
    : []),
  ...(state === "failed"
    ? [{ id: actionNames.retry, label: labels.retry }]
    : []),
];
const cardFor = (item: Message["items"][number]) => ({
  actions: item.actions.map(actionFor),
  title: item.title,
  ...(item.description && { description: item.description }),
  ...(item.image && { image: item.image }),
});
const kindOf = ({ automated, mine }: Message) => {
  if (mine) {
    return "visitor";
  }
  return automated ? "bot" : "human";
};

/** Describe a Zendesk message in the words of the widget. */
export const drawMessage = (
  message: Message,
  options: DrawingOptions
): ChatMessage => {
  const { labels, question = 0 } = options;
  const { actions, items, media, questions, state } = message;
  const current = message.submitted ? undefined : questions[question];
  const form = current
    ? fieldFor(current, options, question === questions.length - 1)
    : {};
  const all = [
    ...actions
      .filter(({ type }) => type !== "reply" || options.last)
      .map(actionFor),
    ...(form.actions ?? []),
    ...(sourcesOf(message, options) ?? []),
    ...extrasOf(message, labels),
  ];
  const content = current
    ? { type: "text" as const, value: message.text || current.label }
    : contentOf(message);
  return {
    author: message.mine ? "visitor" : "agent",
    id: message.id,
    kind: kindOf(message),
    time: message.received * 1000,
    ...(!message.mine && {
      name: message.name,
      ...(!options.hideAvatar && message.avatar && { avatar: message.avatar }),
    }),
    ...(content && { content }),
    ...(all.length > 0 && { actions: all }),
    ...(form.field && { field: form.field }),
    ...(items.length > 0 && { cards: items.map(cardFor) }),
    ...(media && {
      files: [
        {
          image: media.type.startsWith("image/") && media.url !== "",
          name: media.name,
          url: media.url,
        },
      ],
    }),
    ...(message.mine && { status: state ?? "sent" }),
  };
};

export const drawAnswer = (
  answer: LiveAnswer,
  labels: ZendeskLabels,
  showThoughts: boolean
): ChatMessage => {
  const thought = (showThoughts && answer.thought) || labels.thinking;
  return {
    author: "agent",
    content: { type: "text", value: answer.text || thought },
    id: `stream:${answer.id}`,
    name: answer.name,
    time: answer.received * 1000,
    ...(answer.avatar && { avatar: answer.avatar }),
  };
};
