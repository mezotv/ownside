import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface Action {
  id: string;
  type: string;
  label: string;
  url?: string | undefined;
  payload?: string | undefined;
  /** How much of the messenger a panel covers. */
  size: string;
  /** The panel opens as soon as the message arrives. */
  automatic: boolean;
}
export interface Item {
  title: string;
  description?: string | undefined;
  image?: string | undefined;
  actions: Action[];
}
export interface Question {
  name: string;
  label: string;
  type: "text" | "email" | "select";
  placeholder?: string | undefined;
  shortest?: number | undefined;
  longest?: number | undefined;
  options: { label: string; name: string }[];
}
export interface Reference {
  title: string;
  url?: string | undefined;
}
export interface Message {
  id: string;
  /** The name of the message before the service confirmed it. */
  type: string;
  mine: boolean;
  role: string;
  /** An assistant wrote the message. */
  automated: boolean;
  text: string;
  html?: string | undefined;
  /** Seconds since the epoch, as the service counts. */
  received: number;
  name: string;
  avatar?: string | undefined;
  source: Fields;
  metadata: Fields;
  actions: Action[];
  items: Item[];
  questions: Question[];
  answers: { label: string; value: string }[];
  /** The form that this message answers. */
  answerTo?: string | undefined;
  submitted: boolean;
  blocksComposer: boolean;
  media?:
    | { name: string; size?: number | undefined; type: string; url: string }
    | undefined;
  references: Reference[];
  /** Coordinates that a location message carries. */
  place?: { latitude: number; longitude: number } | undefined;
  state?: "sending" | "failed" | undefined;
  /** A draft copy of the file while it is on its way. */
  file?: File | undefined;
}
export interface Conversation {
  id: string;
  createdAt: number | null;
  lastUpdatedAt: number | null;
  displayName: string | null;
  iconUrl: string | null;
  status: string;
  type: string;
  brandId: string | null;
  isDefault: boolean;
  /** Time until which the visitor has read. */
  lastRead?: number | undefined;
  /** Unread messages of the participant. */
  waiting: number;
  unreadCount: number;
  metadata: Fields;
  messages: Message[];
  /** Whether the messages came from the message list of the service. */
  complete: boolean;
  hasPrevious: boolean;
}

const actionOf = (value: Value): Action | undefined => {
  const { _id, fallback, openOnReceive, payload, size, text, type, uri } =
    fieldsOf(value);
  const id = textOf(_id);
  return id
    ? {
        automatic: openOnReceive === true,
        id,
        label: textOf(text) ?? "",
        payload: textOf(payload),
        size: textOf(size) ?? "full",
        type: textOf(type) ?? "",
        url: textOf(uri) ?? textOf(fallback),
      }
    : undefined;
};
const actionsOf = (value: Value) =>
  listOf(value).map(actionOf).filter(isPresent);
const itemOf = (value: Value): Item => {
  const { actions, description, mediaUrl, title } = fieldsOf(value);
  return {
    actions: actionsOf(actions),
    description: textOf(description),
    image: textOf(mediaUrl),
    title: textOf(title) ?? "",
  };
};
const questionOf = (value: Value): Question => {
  const { label, maxSize, minSize, name, options, placeholder, type } =
    fieldsOf(value);
  return {
    label: textOf(label) ?? "",
    longest: numberOf(maxSize),
    name: textOf(name) ?? "",
    options: listOf(options).map((option) => {
      const choice = fieldsOf(option);
      return {
        label: textOf(choice.label) ?? "",
        name: textOf(choice.name) ?? "",
      };
    }),
    placeholder: textOf(placeholder),
    shortest: numberOf(minSize),
    type: type === "email" || type === "select" ? type : "text",
  };
};
const answerOf = (value: Value) => {
  const { email, label, select, text } = fieldsOf(value);
  const [choice] = listOf(select);
  return {
    label: textOf(label) ?? "",
    value:
      textOf(text) ?? textOf(email) ?? textOf(fieldsOf(choice).label) ?? "",
  };
};
const referenceOf = (value: Value): Reference | undefined => {
  const { source, title, uri } = fieldsOf(value);
  const address = textOf(uri);
  const label = textOf(title) ?? textOf(source) ?? address;
  return label ? { title: label, url: address } : undefined;
};

/** Older parts of the service count milliseconds. */
const secondsOf = (value: Value) => {
  const time = numberOf(value);
  if (time === undefined) {
    return Date.now() / 1000;
  }
  return time < 1e10 ? time : time / 1000;
};
const mediaOf = (data: Fields) => {
  const url = textOf(data.mediaUrl);
  return url
    ? {
        name:
          textOf(data.altText) ??
          decodeURIComponent(url.split("/").at(-1)?.split("?")[0] ?? ""),
        size: numberOf(data.mediaSize),
        type: textOf(data.mediaType) ?? "",
        url,
      }
    : undefined;
};
const placeOf = (value: Value) => {
  const { lat, long } = fieldsOf(value);
  const latitude = numberOf(lat);
  const longitude = numberOf(long);
  return latitude === undefined || longitude === undefined
    ? undefined
    : { latitude, longitude };
};

export const messageOf = (value: Value): Message | undefined => {
  if (!isFields(value)) {
    return;
  }
  const id = textOf(value._id);
  if (!id) {
    return;
  }
  const type = textOf(value.type) ?? "text";
  const role = textOf(value.role) ?? "business";
  const isForm = type === "form";
  return {
    actions: actionsOf(value.actions),
    answerTo: textOf(value.quotedMessageId),
    answers: isForm ? [] : listOf(value.fields).map(answerOf),
    automated: listOf(value.subroles).includes("AI"),
    avatar: textOf(value.avatarUrl),
    blocksComposer: value.blockChatInput === true,
    html: textOf(value.htmlText),
    id,
    items: listOf(value.items).map(itemOf),
    media: mediaOf(value),
    metadata: fieldsOf(value.metadata),
    mine: role === "appUser",
    name: textOf(value.name) ?? "",
    place: placeOf(value.coordinates),
    questions: isForm ? listOf(value.fields).map(questionOf) : [],
    received: secondsOf(value.received),
    references: listOf(value.references).map(referenceOf).filter(isPresent),
    role,
    source: fieldsOf(value.source),
    submitted: value.submitted === true,
    text: textOf(value.text) ?? "",
    type,
  };
};
export const messagesOf = (value: Value) =>
  listOf(value).map(messageOf).filter(isPresent);

export const conversationOf = (value: Value): Conversation | undefined => {
  const data = fieldsOf(value);
  const id = textOf(data._id);
  if (!id) {
    return;
  }
  // The service lists only the participant who asks.
  const [self] = listOf(data.participants).map(fieldsOf);
  const brand = textOf(data.brandId) ?? numberOf(data.brandId);
  return {
    brandId: brand === undefined ? null : String(brand),
    complete: false,
    createdAt: numberOf(data.createdAt) ?? null,
    displayName: textOf(data.displayName) ?? null,
    hasPrevious: false,
    iconUrl: textOf(data.iconUrl) ?? null,
    id,
    isDefault: data.isDefault === true,
    lastRead: numberOf(self?.lastRead),
    lastUpdatedAt: numberOf(data.lastUpdatedAt) ?? null,
    messages: messagesOf(data.messages),
    metadata: fieldsOf(data.metadata),
    status: textOf(data.status) ?? "active",
    type: textOf(data.type) ?? "personal",
    unreadCount: numberOf(data.unreadCount) ?? numberOf(self?.unreadCount) ?? 0,
    waiting: numberOf(self?.unreadCount) ?? 0,
  };
};

/** What page code sees of a conversation. */
export const summaryOf = (conversation: Conversation): Fields => {
  const { metadata, unreadCount } = conversation;
  // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
  return {
    id: conversation.id,
    createdAt: conversation.createdAt,
    lastUpdatedAt: conversation.lastUpdatedAt,
    displayName: conversation.displayName,
    iconUrl: conversation.iconUrl,
    status: conversation.status,
    type: conversation.type,
    brandId: conversation.brandId,
    unreadCount,
    ...(metadata["zen:aiAgents:test"] !== undefined && {
      metadata: { "zen:aiAgents:test": metadata["zen:aiAgents:test"] },
    }),
  };
};
