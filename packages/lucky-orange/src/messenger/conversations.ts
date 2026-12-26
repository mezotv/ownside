import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "../context.js";
import { createId } from "../ids.js";
import type { Presence } from "../presence.js";
import {
  createConversation,
  latestMessage,
  readConversation,
  readMessage,
  sortedMessages,
} from "./conversation.js";
import type { Conversation, Message } from "./conversation.js";
import type { Memory } from "./memory.js";
import type { People } from "./people.js";
import { applyActivity, applyChange } from "./realtime.js";
import type { Service } from "./service.js";

const pageSize = 20;

/** What starts a new conversation instead of the introduction. */
export interface Invitation {
  id: string;
  message: string;
}
export interface ConversationParts {
  getSessionId: () => string | undefined;
  memory: Memory;
  onChange: () => void;
  /** Someone else wrote a message in a known conversation. */
  onMessage: (conversation: Conversation, message: Message) => void;
  people: People;
  presence: Presence | undefined;
  service: Service;
  visitorId: string;
}

/** The conversations of the visitor and the one that is open. */
export const createConversations = (
  { settings, signal }: Context,
  {
    getSessionId,
    memory,
    onChange,
    onMessage,
    people,
    presence,
    service,
    visitorId,
  }: ConversationParts
) => {
  const siteId = settings.getSiteId();
  const all = new Map<string, Conversation>();
  let active: Conversation | undefined;
  let hasFollowedMessages = false;

  const remove = (id: string) => {
    all.delete(id);
    if (active?.id === id) {
      active = undefined;
    }
    onChange();
  };
  /** Realtime messages can come before or without a search. */
  const follow = (id: string, conversation: Conversation) => {
    presence?.on(`conversations/${id}/#`, (payload, message) => {
      const { message: written, removed } = applyChange(
        conversation,
        payload,
        message
      );
      if (removed) {
        remove(id);
        return;
      }
      for (const member of conversation.members) {
        void people.lookUp(member);
      }
      if (written && fieldsOf(payload.payload).conversationId === id) {
        onMessage(conversation, written);
      }
      onChange();
    });
    presence?.on(`conversations/${id}/client-events`, (payload) => {
      applyActivity(conversation, payload, visitorId);
      onChange();
    });
  };
  const add = (conversation: Conversation) => {
    const { id } = conversation;
    if (id === undefined || all.has(id)) {
      return;
    }
    all.set(id, conversation);
    follow(id, conversation);
    for (const member of conversation.members) {
      void people.lookUp(member);
    }
    onChange();
  };
  const searchMessages = async (conversation: Conversation, query: Fields) => {
    const { id } = conversation;
    if (id === undefined) {
      return;
    }
    conversation.needsMessages = false;
    if (!hasFollowedMessages) {
      hasFollowedMessages = true;
      presence?.on(
        `user/${visitorId}/conversations/${id}/messages/events`,
        (payload, message) => {
          applyChange(conversation, payload, {
            ...message,
            topic: `conversations/${id}/messages/events`,
          });
          onChange();
        }
      );
    }
    const reply = await quietly(
      service.post(`conversations/threads/${id}/messages/search`, {
        limit: pageSize,
        ...query,
      })
    );
    for (const item of listOf(fieldsOf(reply).hits)) {
      const message = readMessage(item);
      if (message) {
        conversation.messages.set(message.id, message);
        conversation.revision += 1;
      }
    }
    onChange();
  };
  const select = (conversation: Conversation | undefined) => {
    active = conversation;
    memory.set(
      "activeConversation",
      conversation?.id
        ? { id: conversation.id, sessionId: getSessionId() }
        : undefined
    );
    if (conversation?.needsMessages) {
      void searchMessages(conversation, { sort: "name:asc", where: {} });
    }
    onChange();
  };
  const localMessage = (type: string, payload: Fields): Message => ({
    createdAt: Date.now(),
    createdBy: undefined,
    id: createId(siteId, Date.now()),
    isInternal: type === "message",
    payload,
    type,
  });
  const openingOf = (invitation: Invitation | undefined) => {
    const introduction = settings.record("site.chat.messaging.introduction");
    if (invitation) {
      const { id: inviteId, message: content } = invitation;
      return [
        localMessage("invite-triggered", { inviteId }),
        localMessage("message", { content, from: "invite", inviteId }),
      ];
    }
    const content = textOf(introduction.message) ?? "";
    return introduction.active
      ? [localMessage("message", { content, from: "introduction" })]
      : [];
  };
  const lookUp = async (id: string) => {
    const conversation = readConversation(
      await quietly(service.get(`conversations/threads/${id}`))
    );
    if (conversation && !signal.aborted) {
      add(conversation);
    }
    return all.get(id);
  };

  return {
    get active() {
      return active;
    },
    add,
    /** Every known conversation, the newest first. */
    all: () =>
      [...all.values()].toSorted(
        (left, right) =>
          (latestMessage(right)?.createdAt ?? right.createdAt) -
          (latestMessage(left)?.createdAt ?? left.createdAt)
      ),
    changed: onChange,
    get: (id: string) => all.get(id),
    /** Prepare a conversation that the server does not know yet. */
    prepare(invitation?: Invitation) {
      const conversation = createConversation();
      for (const message of openingOf(invitation)) {
        conversation.messages.set(message.id, message);
      }
      return conversation;
    },
    /** Give a new conversation the ID that the server chose. */
    publish(conversation: Conversation, value: Conversation) {
      conversation.id = value.id;
      conversation.members = value.members;
      conversation.status = value.status;
      conversation.visitors = value.visitors;
      conversation.needsMessages = true;
      add(conversation);
      if (active === conversation) {
        select(conversation);
      }
    },
    /** Load what comes before or after the known messages. */
    async searchMore(conversation: Conversation, direction: "newer" | "older") {
      const messages = sortedMessages(conversation);
      const edge = messages.at(direction === "older" ? 0 : -1);
      if (edge) {
        const time = new Date(edge.createdAt).toISOString();
        await searchMessages(
          conversation,
          direction === "older"
            ? { sort: "createdAt:desc", where: { createdAt: { "<": time } } }
            : { sort: "createdAt:asc", where: { createdAt: { ">": time } } }
        );
      }
    },
    select,
    /** Ask the server for the earlier conversations, then follow new ones. */
    async start() {
      const reply = await quietly(
        service.post("conversations/threads/search", {
          limit: pageSize,
          populate: [
            { resource: "states" },
            {
              params: { limit: 1, where: { type: "message" } },
              resource: "messages",
            },
          ],
          sort: "createdAt:desc",
          where: {},
        })
      );
      if (signal.aborted) {
        return;
      }
      for (const item of listOf(fieldsOf(reply).hits)) {
        const conversation = readConversation(item);
        if (conversation) {
          add(conversation);
        }
      }
      presence?.on(
        `user/${visitorId}/conversations/events`,
        ({ id, payload, type }) => {
          const known = isText(id) ? all.get(id) : undefined;
          if (type === "delete" && known?.id) {
            remove(known.id);
          } else if (!known && type === "create" && isFields(payload)) {
            const created = readConversation({ id, ...payload });
            if (created) {
              add(created);
            }
          }
        }
      );
      presence?.on(`visitor/${visitorId}/events`, ({ payload, type }) => {
        const written = fieldsOf(payload);
        const conversationId = textOf(written.conversationId);
        if (type !== "chat-message" || !conversationId) {
          return;
        }
        const receive = async () => {
          const conversation = await lookUp(conversationId);
          const message = readMessage(written);
          if (conversation && message) {
            onMessage(conversation, message);
          }
        };
        if (!all.has(conversationId)) {
          void receive();
        }
      });
      onChange();
    },
  };
};
export type Conversations = ReturnType<typeof createConversations>;
