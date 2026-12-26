import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { ChatMessage, MessageFile } from "@ownside/widget/chat";

import { blocksHtml, escapeHtml } from "./blocks.js";
import { hasApps } from "./cards.js";
import {
  authorName,
  idOf,
  isOwn,
  pictureOf,
  reactionsOf,
  rowsOf,
  secondsOf,
} from "./data.js";
import type { IntercomLabels } from "./labels.js";
import { prepareLinks } from "./links.js";
import { nameSources } from "./sources.js";
import { takeSteps } from "./step-links.js";

/** First words of the IDs of actions inside a message. */
export const actionKinds = {
  calendar: "calendar",
  channel: "channel",
  handover: "handover",
  rate: "rate",
  react: "react",
  reload: "reload",
  reply: "reply",
  retry: "retry",
  step: "step",
  ticket: "ticket",
  visit: "visit",
} as const;

const isAttachment = (block: Fields) => block.type === "attachmentList";
const filesOf = (blocks: readonly Fields[]): MessageFile[] =>
  blocks.filter(isAttachment).flatMap((block) =>
    rowsOf(block.attachments).map((file) => ({
      image: (textOf(file.contentType) ?? "").startsWith("image/"),
      name: textOf(file.name) ?? "",
      url: textOf(file.url) ?? "",
    }))
  );

const collectorField = (
  part: Fields,
  labels: IntercomLabels,
  error?: string
) => {
  const attribute = rowsOf(fieldsOf(part.form).attributes).find(
    (item) => item.value === null || item.value === undefined
  );
  if (part.part_type !== "attribute_collector" || !attribute) {
    return;
  }
  const email = attribute.identifier === "email";
  return {
    name: idOf(attribute.identifier),
    placeholder: textOf(attribute.name) ?? labels.email,
    submitLabel: labels.submit,
    type: email ? ("email" as const) : ("text" as const),
    ...(error && { error }),
  };
};

const ratingActions = (blocks: readonly Fields[]) => {
  const rating = blocks.find((block) => block.type === "conversationRating");
  const chosen = numberOf(rating?.rating_index);
  return rowsOf(rating?.rating_options).map((option) => ({
    id: `${actionKinds.rate}:${idOf(rating?.uuid)}:${idOf(option.index)}`,
    label: textOf(option.unicode_emoticon) ?? "",
    selected: chosen === option.index,
  }));
};

export interface DrawOptions {
  error?: string | undefined;
  labels: IntercomLabels;
  /** Answers can only be chosen for the newest part. */
  latest: boolean;
}
const writerOf = ({ author, part_type: type }: Fields, own: boolean) => {
  if (own) {
    return "visitor";
  }
  return !fieldsOf(author).type || type === "conversation_event"
    ? "system"
    : "agent";
};

/** Answers that the visitor can choose, also those below an answer of the bot. */
export const replyOptionsOf = (part: Fields): Fields[] => [
  ...rowsOf(part.reply_options),
  ...rowsOf(fieldsOf(part.answer_footer).reply_options).map((option) => ({
    ...option,
    type: "quick_reply",
  })),
];
const footerOf = (part: Fields) => {
  const text = textOf(fieldsOf(part.answer_footer).text);
  return text ? `<hr><p>${escapeHtml(text)}</p>` : "";
};

const participantEvents = new Set([
  "participant_added",
  "participant_removed",
  "teammate_joined",
  "temporary_expectations",
]);
/** What happened to the conversation or its ticket, in words. */
const eventText = (part: Fields, labels: IntercomLabels) => {
  const type = textOf(part.part_type) ?? "";
  const event = fieldsOf(part.event_data);
  if (participantEvents.has(type)) {
    return event.participant ? textOf(event.eventAsPlainText) : undefined;
  }
  if (type !== "ticket_status_update") {
    return;
  }
  const custom = textOf(event.customStateLabel);
  return custom
    ? [textOf(event.customStatePrefix), custom].filter(Boolean).join(" · ")
    : labels.ticketChanged(
        labels.ticketStates[textOf(event.status) ?? ""] ??
          textOf(event.status) ??
          "",
        authorName(fieldsOf(part.author))
      );
};
/** Text of an answer that also shows products, or else of any other part. */
export const textBlocks = (part: Fields): Fields[] => {
  const segments = rowsOf(part.segments ?? part.composable_search_content);
  return segments.length
    ? segments.flatMap((segment) => {
        if (segment.type === "text") {
          return rowsOf(segment.blocks);
        }
        const comment = textOf(segment.comment);
        return comment
          ? [{ text: escapeHtml(comment), type: "paragraph" }]
          : [];
      })
    : rowsOf(part.blocks);
};

/** Turn one conversation part into a message. A part without content gives none. */
export const messageOf = (
  part: Fields,
  { error, labels, latest }: DrawOptions
): ChatMessage | undefined => {
  const blocks = listOf(part.blocks).map(fieldsOf);
  const author = fieldsOf(part.author);
  const own = isOwn(part);
  const event = eventText(part, labels);
  const { html: text, steps } = takeSteps(
    event === undefined
      ? blocksHtml(textBlocks(part).filter((block) => !isAttachment(block)))
      : `<p>${escapeHtml(event)}</p>`
  );
  const html = prepareLinks(nameSources(part, text)) + footerOf(part);
  const reactions = reactionsOf(part.reactions_reply);
  const actions = [
    ...(latest
      ? replyOptionsOf(part).map((option) => ({
          id: `${actionKinds.reply}:${idOf(option.uuid)}`,
          label: textOf(option.text) ?? "",
        }))
      : []),
    ...steps.map(({ id, title }) => ({
      id: `${actionKinds.step}:${id}`,
      label: title,
    })),
    ...ratingActions(blocks),
    ...reactions.choices.map(({ index, text: label }) => ({
      id: `${actionKinds.react}:${index}`,
      label,
      selected: reactions.selected === index,
    })),
  ];
  const field = collectorField(part, labels, error);
  const files = filesOf(blocks);
  if (!html && !files.length && !actions.length && !field && !hasApps(part)) {
    return;
  }
  const time = secondsOf(part.created_at);
  const avatar = own ? undefined : pictureOf(author);
  return {
    actions,
    author: event === undefined ? writerOf(part, own) : "system",
    files,
    id: idOf(part.id),
    name: authorName(author),
    ...(avatar && { avatar }),
    ...(field && { field }),
    ...(html && {
      content: { images: true, type: "html" as const, value: html },
    }),
    ...(own && {
      status:
        part.seen_by_admin === "seen" ? ("read" as const) : ("sent" as const),
    }),
    ...(time !== undefined && { time }),
  };
};
