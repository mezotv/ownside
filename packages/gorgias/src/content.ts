import {
  fieldsOf,
  isNumber,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type {
  ChatMessage,
  MessageAction,
  MessageCard,
  MessageField,
  MessageFile,
} from "@ownside/widget/chat";

import type { Author } from "./authors.js";
import type { Texts } from "./texts.js";
import { splitVideos } from "./video.js";

export interface StoredMessage {
  id: string;
  /** Number that the service assigned. Pending messages have none. */
  number?: number;
  content: Fields;
  created: string;
  fromAgent: boolean;
  /** The service does not know this message. */
  local?: boolean;
  sender: Fields;
  state: "delivered" | "failed" | "pending";
}

const escaped = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);
export const escapeHtml = (text: string) =>
  text.replaceAll(/[&<>"']/gu, (mark) => escaped.get(mark) ?? mark);

/** The two forms in which the service stores what a shopper wrote. */
export const textContent = (text: string) => ({
  html: escapeHtml(text).replaceAll("\n", "<br>"),
  text,
});

/** Reduce trusted page markup to its text. The document that parses it is inert. */
export const markupContent = (html: string) => ({
  html,
  text: new DOMParser().parseFromString(html, "text/html").body.textContent,
});

export const readMessage = (value: Value): StoredMessage | undefined => {
  const source = fieldsOf(value);
  const number = numberOf(source.id);
  const id =
    textOf(source.messageId) ??
    (number === undefined ? undefined : String(number));
  if (id === undefined) {
    return undefined;
  }
  const created = textOf(source.createdDatetime);
  return {
    content: fieldsOf(source.content),
    created:
      created && !Number.isNaN(Date.parse(created))
        ? created
        : new Date().toISOString(),
    fromAgent: source.fromAgent === true,
    id,
    ...(number !== undefined && { number }),
    sender: fieldsOf(source.senderInfo),
    state: "delivered",
  };
};

export const metadataOf = (message: StoredMessage) =>
  fieldsOf(message.content.metadata);
/** Internal notes to other clients. They are never shown. */
export const isSignal = (message: StoredMessage) =>
  metadataOf(message).type === "signal" ||
  fieldsOf(message.content.helpdeskMetadata).type === "signal";
export const isAutomated = (message: StoredMessage) =>
  message.sender.isBot === true;
/** The service's AI agent wrote this. Rules and other bots have no such mark. */
export const isAssistant = ({ content, fromAgent }: StoredMessage) =>
  fromAgent &&
  Boolean(textOf(fieldsOf(content.helpdeskMetadata).ai_agent_message_type));

const formTypes = new Set([
  "optional-email-capture-form",
  "self-service-email-capture-form",
  "field-capture-form",
]);
export const formType = (message: StoredMessage) => {
  const type = textOf(message.content.type) ?? "";
  return formTypes.has(type) ? type : undefined;
};

const unshownPictures = /hei[cf]|tiff?/u;
export const money = (price: Value, currency: Value, language: string) => {
  const amount = isNumber(price) ? price : Number(textOf(price) ?? Number.NaN);
  const code = textOf(currency);
  if (Number.isNaN(amount) || !code) {
    return textOf(price);
  }
  try {
    return new Intl.NumberFormat(language, {
      currency: code,
      currencyDisplay: "narrowSymbol",
      style: "currency",
      useGrouping: false,
    }).format(amount);
  } catch {
    return `${amount} ${code}`;
  }
};

const readCard = (
  source: Fields,
  buttonLabel: string,
  language: string
): MessageCard => {
  const extra = fieldsOf(source.extra);
  const title = textOf(source.name) ?? textOf(source.title) ?? "";
  const link =
    textOf(source.url) ?? textOf(extra.product_link) ?? textOf(extra.link);
  const image =
    textOf(source.featured_image) ??
    textOf(extra.featured_image) ??
    textOf(source.featureImageUrl) ??
    textOf(source.contentUrl);
  const description = [
    textOf(extra.variant_name),
    money(
      extra.price ?? source.price,
      extra.currency ?? source.currency,
      language
    ),
  ]
    .filter(isPresent)
    .join(" · ");
  return {
    ...(link && {
      actions: [
        {
          id: "product",
          label: buttonLabel,
          name: `${buttonLabel}: ${title}`,
          url: link,
        },
      ],
    }),
    ...(description && { description }),
    ...(image && { image }),
    title,
  };
};

const readFile = (source: Fields): MessageFile | undefined => {
  const url = textOf(source.url);
  if (!url?.includes("/")) {
    return undefined;
  }
  const type = textOf(source.contentType) ?? "";
  const path = url.split("?")[0] ?? url;
  return {
    ...(type.startsWith("audio/") && { audio: true }),
    ...(type.startsWith("image/") &&
      !unshownPictures.test(type) && { image: true }),
    name: textOf(source.name) ?? path.split("/").at(-1) ?? url,
    url,
  };
};

const ratingReasons = [
  ["not_helpful", "aiDidntSolveIssue"],
  ["inaccurate_info", "aiInaccurateInfo"],
  ["not_satisfied_with_outcome", "aiUnsatisfactoryOutcome"],
  ["confusing_response", "aiConfusingResponse"],
  ["other", "other"],
] as const;

export interface Look {
  /** The person above a message, as the account wants it shown. */
  author: (sender: Fields) => Author;
  texts: Texts;
  /** Videos and products, which keep their state when the message is drawn again. */
  body?: HTMLElement;
  /** Name of the link on a product. */
  cardLabel?: string;
  /** Local answers that belong to a message, such as a rating in progress. */
  field?: { error?: string; value?: string };
  rating?: "asked" | "done";
  /** The opinion that the visitor already gave. */
  rated?: string;
  offerRating?: boolean;
}

/** The visitor's opinion of an automated answer, from this page or the service. */
export const ratingOf = (message: StoredMessage) =>
  textOf(message.content.binaryRating) ??
  textOf(fieldsOf(metadataOf(message).rating).value);

const ratingActions = (look: Look): MessageAction[] => {
  if (look.rated) {
    return [
      {
        id: "rated:positive",
        label: "👍",
        name: "Like",
        selected: look.rated === "positive",
      },
      {
        id: "rated:negative",
        label: "👎",
        name: "Dislike",
        selected: look.rated === "negative",
      },
    ];
  }
  if (look.rating === "asked") {
    return [
      ...ratingReasons.map(([reason, key]) => ({
        id: `rate:negative:${reason}`,
        label: look.texts.portal(key),
      })),
      { id: "rate:negative:", label: look.texts.app("close") },
    ];
  }
  return look.offerRating
    ? [
        { id: "rate:positive", label: "👍", name: "Like" },
        { id: "rate:negative", label: "👎", name: "Dislike" },
      ]
    : [];
};

const isArticle = ({ content }: StoredMessage) =>
  content.type === "article-recommendation";
const articleCard = ({ content }: StoredMessage, texts: Texts): MessageCard => {
  const url = textOf(content.embeddedUrl) ?? textOf(content.url);
  return {
    ...(url && {
      actions: [{ id: "article", label: texts.app("readMore"), url }],
    }),
    description: textOf(content.preview) ?? "",
    title: textOf(content.title) ?? "",
  };
};
const cardsOf = (message: StoredMessage, look: Look): MessageCard[] => {
  const reference = fieldsOf(metadataOf(message).productReference);
  return [
    ...(textOf(reference.title)
      ? [readCard(reference, look.cardLabel ?? "", look.texts.language)]
      : []),
    ...(isArticle(message) ? [articleCard(message, look.texts)] : []),
  ];
};
const filesOf = ({ content }: StoredMessage) =>
  listOf(content.attachments)
    .map(fieldsOf)
    .filter(
      ({ contentType }) =>
        !textOf(contentType)?.startsWith("application/product")
    )
    .map(readFile)
    .filter(isPresent);

const bodyOf = (message: StoredMessage): ChatMessage["content"] => {
  const { content } = message;
  const html = textOf(content.html);
  if (html) {
    const { html: value } = splitVideos(html);
    return value ? { images: true, type: "html", value } : undefined;
  }
  const text = isArticle(message) ? "" : (textOf(content.text) ?? "");
  const code = textOf(fieldsOf(content.helpdeskMetadata).discount_code);
  return text
    ? { type: "text", value: code ? `${text}\n${code}` : text }
    : undefined;
};

const fieldOf = (
  { content }: StoredMessage,
  { field, texts }: Look
): MessageField => {
  const isText = content.fieldCaptureType === "string";
  const title = isText ? textOf(content.fieldCaptureTitle) : undefined;
  return {
    ...(field?.error && { error: field.error }),
    name: "email",
    placeholder: title ?? texts.app("emailCapturePlaceholder"),
    submitLabel: texts.portal("submit"),
    type: isText ? "text" : "email",
    value: textOf(content.capturedValue) ?? field?.value ?? "",
  };
};

const statuses = {
  delivered: "sent",
  failed: "failed",
  pending: "sending",
} as const;
/** Who wrote a message, and what became of one that the visitor sent. */
const authorOf = (
  { fromAgent, sender, state }: StoredMessage,
  look: Look
): Pick<ChatMessage, "author" | "avatar" | "initials" | "name" | "status"> => {
  if (!fromAgent) {
    return { author: "visitor", status: statuses[state] };
  }
  return {
    author: "agent",
    ...look.author(sender),
  };
};

/** After signing in, the chat shows the visitor's address in place of the answer. */
const signedInAs = (message: StoredMessage) => {
  const { ai_agent_message_type: kind, capturedMail } = metadataOf(message);
  return message.fromAgent && kind === "customer_authentication_success"
    ? textOf(capturedMail)
    : undefined;
};

/** Build the visible form of a stored message. */
export const presentMessage = (
  message: StoredMessage,
  look: Look
): ChatMessage => {
  const address = signedInAs(message);
  if (address) {
    return {
      author: "visitor",
      content: { type: "text", value: address },
      id: message.id,
      time: Date.parse(message.created),
    };
  }
  const actions =
    message.state === "failed"
      ? [{ id: "retry", label: look.texts.app("clickToRetry") }]
      : ratingActions(look);
  const cards = cardsOf(message, look);
  const files = filesOf(message);
  const content = bodyOf(message);
  return {
    ...authorOf(message, look),
    ...(actions.length > 0 && { actions }),
    ...(look.body && { body: look.body }),
    ...(cards.length > 0 && { cards }),
    ...(content && { content }),
    ...(formType(message) && { field: fieldOf(message, look) }),
    ...(files.length > 0 && { files }),
    id: message.id,
    time: Date.parse(message.created),
  };
};
