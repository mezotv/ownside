import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface Attachment {
  address: string;
  mime: string;
  name: string;
  /** Share of the upload that is done, from 0 to 1. */
  progress?: number;
  size?: number;
}
export interface Author {
  avatar?: string;
  id: string;
  name: string;
}
export type Delivery = "delivered" | "failed" | "none" | "sending" | "sent";
export interface FormAnswer {
  label: string;
  value: string;
}
export interface Reference {
  /** Members that a click reports back to the service. */
  report: Fields;
  title: string;
  url: string;
}
/** Extra content of an answer that the chatbot generated. */
export interface Generated {
  /** Ask whether the answer helped. */
  asks: boolean;
  references: readonly Reference[];
}
export interface Message {
  attachments: readonly Attachment[];
  author: Author;
  /** Sent on behalf of the visitor by the chatbot. */
  auto?: boolean;
  body: string;
  bot?: boolean;
  delivery: Delivery;
  form?: readonly FormAnswer[];
  generated?: Generated;
  html?: string;
  id: string;
  /** From the account to the visitor. */
  inbound: boolean;
  markdown?: boolean;
  opened?: boolean;
  time: number;
  /** Answers of a finished chatbot. Stored with the conversation, never drawn. */
  transcript?: readonly Fields[];
}

/** Stands for the rating that the account can put into a message. */
const surveyMark = "{{survey}}";
const stars = "★ ★ ★ ★ ★";
const inlineLimit = 1_048_576;
const first = (...values: Value[]) =>
  values.find((value) => value !== undefined && value !== null);

const readAuthor = (value: Value): Author => {
  const author = fieldsOf(value);
  const avatar = textOf(
    first(author.avatar_url, author.avatarUrl, author.avatar)
  );
  const name = textOf(
    first(author.name, author.display_name, author.handle, author.username)
  );
  return {
    ...(avatar && { avatar }),
    id: String(first(author.id, author.handle, "")),
    name: name ?? "",
  };
};
/** A push can carry the bytes of a small file instead of its address. */
const inlineFile = (data: Value, type: string) => {
  const bytes = listOf(fieldsOf(data).data).filter(isNumber);
  return bytes.length && bytes.length <= inlineLimit
    ? URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }))
    : "";
};
export const readAttachment = (value: Value): Attachment => {
  const file = fieldsOf(value);
  const size = numberOf(first(file.file_size, file.fileSize, file.size));
  const mime =
    textOf(first(file.mime_type, file.mimeType, file.content_type)) ?? "";
  return {
    address:
      textOf(first(file.download_url, file.downloadUrl)) ??
      inlineFile(file.data, mime),
    mime,
    name: textOf(first(file.file_name, file.fileName)) ?? "",
    ...(size !== undefined && { size }),
  };
};

/** Read a message from the service. History and pushes name members differently. */
export const readMessage = (value: Value): Message | undefined => {
  if (!isFields(value)) {
    return;
  }
  const nested = fieldsOf(value.message);
  const item = isText(first(nested.body, nested.text)) ? nested : value;
  const id = first(item.ext_id, item.extId, item.id, item.messageId);
  if (id === undefined) {
    return;
  }
  const { html } = item;
  const responses = first(
    item.decision_tree_responses,
    item.decisionTreeResponses
  );
  const auto = first(item.is_auto_reply, item.isAutoReply) === true;
  return {
    attachments: listOf(item.attachments).map(readAttachment),
    author: readAuthor(first(item.sender, item.author)),
    ...(auto && { auto }),
    body: (textOf(first(item.blurb, item.text)) ?? "").replaceAll(
      surveyMark,
      stars
    ),
    delivery: "none",
    ...(isText(html) && { html: html.replaceAll(surveyMark, stars) }),
    id: String(id),
    inbound: Boolean(first(item.is_inbound, item.isInbound)),
    ...(Boolean(item.recipientOpenedDate) && { opened: true }),
    time: numberOf(first(item.date, item.sent_at, item.sentAt)) ?? Date.now(),
    ...(Array.isArray(responses) && {
      transcript: responses.filter(isFields),
    }),
  };
};

/** Add messages by ID, oldest first. A message that is known keeps its place. */
export const mergeMessages = (
  known: readonly Message[],
  added: readonly Message[]
) => {
  const all = new Map(known.map((message) => [message.id, message]));
  for (const message of added) {
    const old = all.get(message.id);
    all.set(message.id, {
      ...message,
      ...(old && old.delivery !== "none" && { delivery: old.delivery }),
      ...(old?.opened && { opened: true }),
    });
  }
  return [...all.values()].toSorted(
    (before, after) => before.time - after.time
  );
};

/** Whether the message has anything to draw. */
export const isDrawn = (message: Message) =>
  Boolean(
    message.body ||
    message.html ||
    message.attachments.length ||
    message.form?.length
  );
export const isFromVisitor = (message: Message) =>
  !message.inbound && !message.transcript;

const markup = /[<&]/u;
/** A line of text without the markup of the message. */
export const plainText = (html: string) =>
  markup.test(html)
    ? new DOMParser().parseFromString(html, "text/html").body.textContent.trim()
    : html;

const kilobyte = 1000;
/** The size as the file card shows it. */
export const sizeText = (size: number) => {
  if (size < kilobyte) {
    return `${size}B`;
  }
  const [amount, unit] =
    size < kilobyte ** 2
      ? [size / kilobyte, "KB"]
      : [size / kilobyte ** 2, "MB"];
  return `${Math.round(amount * 10) / 10}${unit}`;
};
