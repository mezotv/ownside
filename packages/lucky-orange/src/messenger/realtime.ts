import { fieldsOf, isFields, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createId } from "../ids.js";
import type { BrokerMessage } from "../mqtt.js";
import { readMessage, updateConversation } from "./conversation.js";
import type { Conversation, Message, Typing } from "./conversation.js";

export interface Change {
  /** Someone wrote a message. */
  message?: Message;
  /** The conversation does not exist any more. */
  removed?: boolean;
}

/** Apply one realtime message of the topics below `conversations/<id>/`. */
export const applyChange = (
  conversation: Conversation,
  payload: Fields,
  { retained, topic }: BrokerMessage
): Change => {
  const parts = topic.split("/").slice(2);
  if (parts.at(-1) !== "events") {
    return {};
  }
  const [child] = parts;
  if (parts.length === 1) {
    if (payload.type === "delete") {
      return { removed: true };
    }
    updateConversation(conversation, fieldsOf(payload.payload));
    return {};
  }
  // A retained message is older than what the search returned.
  if (retained) {
    return {};
  }
  const id = textOf(payload.id) ?? textOf(fieldsOf(payload.payload).id) ?? "";
  const isGone = payload.type === "delete";
  if (child === "states") {
    if (isGone) {
      conversation.states.delete(id);
    } else {
      conversation.states.set(id, {
        ...conversation.states.get(id),
        ...fieldsOf(payload.payload),
        id,
      });
    }
    return {};
  }
  if (child !== "messages") {
    return {};
  }
  if (isGone) {
    conversation.messages.delete(id);
    return {};
  }
  const message = readMessage({ id, ...fieldsOf(payload.payload) });
  if (!message) {
    return {};
  }
  const isNew = !conversation.messages.has(id);
  conversation.messages.set(id, message);
  if (message.createdBy) {
    conversation.typing.delete(message.createdBy);
  }
  return isNew ? { message } : {};
};

const applyTyping = (
  typing: Map<string, Typing>,
  userId: string,
  payload: Value
) => {
  const known = typing.get(userId);
  if (!payload) {
    typing.delete(userId);
    return;
  }
  if (known?.isSent) {
    return;
  }
  const words = isFields(payload)
    ? { ...known?.words, ...payload }
    : (known?.words ?? {});
  typing.set(userId, {
    id: known?.id ?? createId("typing", Date.now()),
    isActive: payload !== "timeout" && payload !== "sent",
    isSent: payload === "sent",
    words,
  });
};
/** Apply what the others do right now, such as typing. */
export const applyActivity = (
  conversation: Conversation,
  { createdBy, payload, type }: Fields,
  visitorId: string
) => {
  if (!isText(createdBy) || createdBy === visitorId) {
    return;
  }
  if (type === "isTyping") {
    applyTyping(conversation.typing, createdBy, payload);
    return;
  }
  const next = textOf(fieldsOf(payload).transferredTo);
  if (type === "transferred" && next && !conversation.members.includes(next)) {
    conversation.members = [
      ...conversation.members.filter((id) => id !== createdBy),
      next,
    ];
    conversation.status = "published";
  }
};
