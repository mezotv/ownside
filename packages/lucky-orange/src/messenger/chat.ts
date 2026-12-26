import { quietly } from "@ownside/core/async";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Events } from "../events.js";
import type { Presence } from "../presence.js";
import {
  contentOf,
  latestId,
  readConversation,
  readMessage,
  stateOf,
} from "./conversation.js";
import type { Conversation, Message } from "./conversation.js";
import type { Conversations } from "./conversations.js";
import type { Service } from "./service.js";

export interface ChatParts {
  conversations: Conversations;
  events: Events;
  presence: Presence | undefined;
  service: Service;
  visitorId: string;
}

const pathOf = ({ id }: Conversation, child: string) =>
  `conversations/threads/${id}/${child}`;

/** What the visitor does in a conversation. */
export const createChat = (
  { signal }: Context,
  { conversations, events, presence, service, visitorId }: ChatParts
) => {
  /** Conversations that the visitor closed since this page opened. */
  const minimized = new Set<Conversation>();
  const track = (name: string, meta: Fields) =>
    events.track(name, meta, { namespace: "conversations" });

  const post = async (
    conversation: Conversation,
    body: { internal?: boolean; payload: Fields; type: string }
  ) => {
    const reply = await service.post(pathOf(conversation, "messages"), body);
    const message = readMessage(reply);
    if (message && !signal.aborted) {
      conversation.messages.set(message.id, message);
      conversations.changed();
    }
  };
  const saveState = async (conversation: Conversation, state: Fields) => {
    const reply = fieldsOf(
      await quietly(service.post(pathOf(conversation, "states"), state))
    );
    const id = textOf(reply.id);
    if (id && !signal.aborted) {
      conversation.states.set(id, {
        ...conversation.states.get(id),
        ...reply,
      });
      conversation.revision += 1;
      conversations.changed();
    }
  };
  /** The server only hears of a conversation when the visitor writes. */
  const publish = async (conversation: Conversation) => {
    if (conversation.id !== undefined) {
      return;
    }
    const opening = [...conversation.messages.values()];
    const created = readConversation(
      await service.post("conversations/threads", {
        members: conversation.members,
      })
    );
    if (!created) {
      throw new Error("Lucky Orange did not create a conversation");
    }
    conversations.publish(conversation, created);
    for (const { payload, type } of opening) {
      // Each message is sent once the server has the one before it.
      // oxlint-disable-next-line no-await-in-loop
      await post(conversation, { internal: true, payload, type });
    }
    track("Conversation Created", {
      conversationId: conversation.id,
      members: conversation.members,
    });
  };
  const send = async (
    conversation: Conversation,
    type: string,
    payload: Fields
  ) => {
    await publish(conversation);
    await post(conversation, { payload, type });
  };

  return {
    /** Send pictures. The server keeps the files and returns their addresses. */
    async attach(conversation: Conversation, files: readonly File[]) {
      await publish(conversation);
      const uploaded = await service.upload(
        `files/upload?topicId=${conversation.id}`,
        files
      );
      await post(conversation, {
        payload: { comments: null, files: uploaded },
        type: "files",
      });
    },
    async explainRating(
      conversation: Conversation,
      request: Message,
      feedback: string
    ) {
      await send(conversation, "ratingFeedback", { feedback });
      track("Conversation Feedback Given", {
        conversationId: conversation.id,
        feedback,
      });
      await saveState(conversation, {
        ratedAt: { feedback: true, messageId: request.id },
      });
    },
    async rate(conversation: Conversation, request: Message, rating: number) {
      const ratedUser = conversation.members;
      await send(conversation, "rating", { ratedUser, rating });
      track("Conversation Rated", {
        conversationId: conversation.id,
        ratedUser,
        rating,
      });
      await saveState(conversation, { ratedAt: { messageId: request.id } });
    },
    /** Remember which message the visitor has seen last. */
    async read(conversation: Conversation, messageId = latestId(conversation)) {
      const readAt = fieldsOf(stateOf(conversation, visitorId)?.readAt);
      if (conversation.id && messageId && readAt.messageId !== messageId) {
        await saveState(conversation, { readAt: { messageId } });
      }
    },
    say: (conversation: Conversation, content: string) =>
      send(conversation, "message", { content }),
    /** Tell the operators that the visitor closed or opened the window again. */
    async showWindow(conversation: Conversation, isOpen: boolean) {
      if (
        conversation.id === undefined ||
        isOpen !== minimized.has(conversation)
      ) {
        return;
      }
      if (isOpen) {
        minimized.delete(conversation);
      } else {
        minimized.add(conversation);
      }
      await quietly(
        post(conversation, {
          payload: {},
          type: isOpen ? "maximize" : "minimize",
        })
      );
    },
    /** Say that the visitor types. */
    tellTyping({ id }: Conversation, payload: Value) {
      if (id !== undefined) {
        presence?.publish(`conversations/${id}/client-events`, {
          createdAt: Date.now(),
          createdBy: visitorId,
          payload,
          type: "isTyping",
        });
      }
    },
  };
};
export type Chat = ReturnType<typeof createChat>;

/** An internal copy of a message is not shown next to the message itself. */
export const withoutCopies = (messages: readonly Message[]) =>
  messages.filter((message, index) => {
    const content = contentOf(message);
    return !(
      message.isInternal &&
      content &&
      messages.some(
        (other, place) => place < index && contentOf(other) === content
      )
    );
  });
