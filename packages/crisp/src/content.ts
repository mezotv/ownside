import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type {
  ChatMessage,
  MessageAction,
  MessageCard,
  MessageFile,
} from "@ownside/widget/chat";

import { originalImage, resizedImage } from "./images.js";
import type { Faces } from "./images.js";
import type { CrispLabels } from "./labels.js";
import type { Message } from "./messages.js";

const fileOf = (content: Fields, fallback: string): MessageFile[] => {
  const url = textOf(content.url);
  const type = textOf(content.type) ?? "";
  return url
    ? [
        {
          audio: type.startsWith("audio/"),
          image: type.startsWith("image/"),
          name: textOf(content.name) ?? fallback,
          ...(type.startsWith("image/") && {
            preview:
              type === "image/gif" ? originalImage(url) : resizedImage(url),
          }),
          url,
        },
      ]
    : [];
};
const linkActions = (actions: Fields[]): MessageAction[] =>
  actions.flatMap((action) => {
    const url = textOf(action.url);
    return url ? [{ id: url, label: textOf(action.label) ?? url, url }] : [];
  });
const cardOf = (target: Fields, size?: number): MessageCard => {
  const image = textOf(target.image);
  return {
    actions: linkActions(listOf(target.actions).map(fieldsOf)),
    description: textOf(target.description) ?? "",
    title: textOf(target.title) ?? "",
    ...(image && { image: resizedImage(image, size) }),
  };
};
const previewsOf = (raw: Fields): MessageCard[] =>
  listOf(raw.preview).map((item) => {
    const link = fieldsOf(item);
    const { excerpt, image } = fieldsOf(link.preview);
    const url = textOf(link.url) ?? "";
    return cardOf({
      actions: [{ label: textOf(link.website) ?? url, url }],
      description: excerpt,
      image,
      title: link.title,
    });
  });

type Body = Partial<ChatMessage>;
const text = (value: string): Body => ({
  content: { type: "markdown", value },
});
const bodyOf = (message: Message, labels: CrispLabels): Body => {
  const content = fieldsOf(message.content);
  const caption = textOf(content.text) ?? "";
  switch (message.type) {
    case "text": {
      return {
        ...text(textOf(message.content) ?? ""),
        files: listOf(message.raw.attachments).flatMap((item) =>
          fileOf(fieldsOf(item), labels.article)
        ),
      };
    }
    case "animation": {
      return {
        files: fileOf({ ...content, type: "image/gif" }, labels.gif),
      };
    }
    case "audio":
    case "file": {
      return { files: fileOf(content, labels.attach) };
    }
    case "picker": {
      const actions = listOf(content.choices).map((item) => {
        const choice = fieldsOf(item);
        const action = fieldsOf(choice.action);
        const icon = textOf(choice.icon);
        const label = textOf(choice.label) ?? "";
        const url = action.type === "link" ? textOf(action.target) : "";
        return {
          id: String(choice.value ?? ""),
          label: icon ? `${icon} ${label}` : label,
          selected: choice.selected === true,
          ...(url && { url }),
        };
      });
      return { ...text(caption), actions };
    }
    case "field": {
      return {
        ...text(caption),
        field: {
          placeholder: textOf(content.explain) ?? "",
          value: textOf(content.value) ?? "",
        },
      };
    }
    case "carousel": {
      return {
        ...text(caption),
        cards: listOf(content.targets).map((item) =>
          cardOf(fieldsOf(item), 340)
        ),
      };
    }
    default: {
      return text(caption);
    }
  }
};

/** Turn a stored message into one the chat surface can draw. */
export const toChatMessage = (
  message: Message,
  labels: CrispLabels,
  faces: Faces
): ChatMessage => {
  const avatar = message.mine ? undefined : faces.message(message.raw);
  const user = fieldsOf(message.raw.user);
  const body = bodyOf(message, labels);
  const previews = previewsOf(message.raw);
  const settled = message.read ? "read" : "sent";
  return {
    ...body,
    ...(avatar && { avatar }),
    author: message.mine ? "visitor" : "agent",
    id: String(message.fingerprint),
    name: textOf(user.nickname) ?? "",
    time: message.timestamp,
    ...(previews.length && { cards: [...(body.cards ?? []), ...previews] }),
    ...(message.mine && { status: message.status ?? settled }),
  };
};

const shown = new Set([
  "animation",
  "audio",
  "carousel",
  "field",
  "file",
  "picker",
  "text",
]);
/** Notes and events belong to the operators. */
export const isShown = (message: Message) => shown.has(message.type);
export const summaryOf = (message: Message | undefined) =>
  textOf(message?.content) ??
  textOf(fieldsOf(message?.content).text) ??
  textOf(fieldsOf(message?.content).name) ??
  "";
