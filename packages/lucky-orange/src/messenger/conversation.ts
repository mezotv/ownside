import {
  fieldsOf,
  isFields,
  isFlag,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface Message {
  createdAt: number;
  createdBy: string | undefined;
  id: string;
  /** Written by the site itself, such as the introduction. */
  isInternal: boolean;
  payload: Fields;
  type: string;
}
export interface Typing {
  /** Names the draft, as it counts as the latest message. */
  id: string;
  isActive: boolean;
  isSent: boolean;
  words: Fields;
}
export interface Conversation {
  createdAt: number;
  /** A new conversation has no ID until the first message. */
  id: string | undefined;
  image?: string | undefined;
  isClosed: boolean;
  members: string[];
  messages: Map<string, Message>;
  needsMessages: boolean;
  /** Grows when a reply of the server adds something. */
  revision: number;
  /** What each participant has read, archived and rated. */
  states: Map<string, Fields>;
  status: string;
  /** How many messages the server knows. */
  total: number;
  typing: Map<string, Typing>;
  visitors: string[];
}

/** Times come as texts or as numbers. */
const timeOf = (value: Value) => {
  const time = new Date(numberOf(value) ?? textOf(value) ?? Number.NaN);
  return Number.isNaN(time.getTime()) ? Date.now() : time.getTime();
};
export const readMessage = (value: Value): Message | undefined => {
  const { createdAt, createdBy, id, internal, payload, type } = fieldsOf(value);
  return textOf(id) && textOf(type)
    ? {
        createdAt: timeOf(createdAt),
        createdBy: textOf(createdBy),
        id: String(id),
        isInternal: Boolean(internal),
        payload: fieldsOf(payload),
        type: String(type),
      }
    : undefined;
};
export const contentOf = ({ payload }: Message) =>
  textOf(payload.content) ?? "";
/** The time in milliseconds is part of each ID. */
export const timeOfId = (id: Value) =>
  Number(/^[^-]+-(?<time>\d+)-/u.exec(String(id))?.groups?.time ?? 0);

const textsOf = (value: Value) =>
  listOf(value).flatMap((item) => textOf(item) ?? []);
const isClosed = ({ deleted, topic }: Fields) => Boolean(deleted || topic);

export const createConversation = (
  value: Partial<Conversation> = {}
): Conversation => ({
  createdAt: Date.now(),
  id: undefined,
  isClosed: false,
  members: [],
  messages: new Map(),
  needsMessages: false,
  revision: 0,
  states: new Map(),
  status: "new",
  total: 0,
  typing: new Map(),
  visitors: [],
  ...value,
});
export const readConversation = (value: Value): Conversation | undefined => {
  if (!isFields(value) || !textOf(value.id)) {
    return;
  }
  const messages = fieldsOf(value.messages);
  const conversation = createConversation({
    createdAt: timeOf(value.createdAt),
    id: String(value.id),
    isClosed: isClosed(value),
    members: textsOf(value.members),
    needsMessages: true,
    status: textOf(value.status) ?? "",
    total: numberOf(messages.total) ?? 0,
    visitors: textsOf(value.visitors),
  });
  for (const item of listOf(messages.hits)) {
    const message = readMessage(item);
    if (message) {
      conversation.messages.set(message.id, message);
    }
  }
  for (const state of listOf(fieldsOf(value.states).hits).filter(isFields)) {
    conversation.states.set(String(state.id), state);
  }
  return conversation;
};
/** Apply what the server says has changed. */
export const updateConversation = (
  conversation: Conversation,
  change: Fields
) => {
  if (Array.isArray(change.members)) {
    conversation.members = textsOf(change.members);
  }
  if (Array.isArray(change.visitors)) {
    conversation.visitors = textsOf(change.visitors);
  }
  conversation.status = textOf(change.status) ?? conversation.status;
  if (isFlag(change.deleted) || change.topic !== undefined) {
    conversation.isClosed = isClosed(change);
  }
};

export const sortedMessages = ({ messages }: Conversation) =>
  [...messages.values()].toSorted(
    (left, right) => left.createdAt - right.createdAt
  );
export const latestMessage = (conversation: Conversation) =>
  sortedMessages(conversation).findLast(({ type }) => type === "message");
/** The ID of the last message, or of what somebody types right now. */
export const latestId = (conversation: Conversation) =>
  [...conversation.typing.values()].at(-1)?.id ??
  latestMessage(conversation)?.id;
export const stateOf = ({ states }: Conversation, visitorId: string) =>
  [...states.values()].find(({ userId }) => userId === visitorId);

/** Count what the visitor has not read. */
export const countUnread = (conversation: Conversation, visitorId: string) => {
  const state = stateOf(conversation, visitorId);
  if (!state) {
    return conversation.visitors.includes(visitorId) ? conversation.total : 0;
  }
  const texts = [...conversation.messages.values()].filter(
    (message) => message.type === "message" && contentOf(message)
  );
  const after = (time: number) => texts.filter(({ id }) => timeOfId(id) > time);
  const archived = fieldsOf(state.archivedAt).messageId;
  if (archived && after(timeOfId(archived)).length === 0) {
    return 0;
  }
  return after(timeOfId(fieldsOf(state.readAt).messageId)).filter(
    ({ createdBy }) => createdBy !== visitorId
  ).length;
};
