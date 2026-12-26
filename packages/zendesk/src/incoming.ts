import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Channels } from "./channels.js";
import type { Core } from "./core.js";
import type { Metadata } from "./metadata.js";
import type { Panels } from "./panels.js";
import { conversationOf, messageOf } from "./records.js";
import type { Conversation, Message } from "./records.js";
import type { Sound } from "./sound.js";
import { findConversation, mergeMessages } from "./state.js";
import type { Streams } from "./streams.js";
import type { Talk } from "./talk.js";
import type { Visitor } from "./visitor.js";
import type { Waiting } from "./waiting.js";

const typingLimit = 20_000;

export interface IncomingParts {
  channels: Channels;
  metadata: Metadata;
  panels: Panels;
  sound: Sound;
  streams: Streams;
  talk: Talk;
  visitor: () => Visitor;
  waiting: Waiting;
  /** Show who is writing. Null hides it. */
  setTyping: (name: string | null) => void;
}

/** Apply what the realtime service reports. */
export const createIncoming = (core: Core, parts: IncomingParts) => {
  const { analytics, events, identity, state } = core;
  const { channels, metadata, panels, sound, streams, talk, waiting } = parts;
  let stopTyping: (() => void) | undefined;

  const typing = (id: string, name: string | null) => {
    if (id === state.activeId) {
      stopTyping?.();
      stopTyping = undefined;
      parts.setTyping(name);
      if (name !== null) {
        stopTyping = later(core.visit(), typingLimit, () =>
          parts.setTyping(null)
        );
      }
    }
  };
  /** This page sent the message, so it is already in the list. */
  const isEcho = ({ mine, source }: Message) =>
    mine &&
    source.id === identity.clientId &&
    source.sessionId === identity.sessionId;
  const completeUpload = (conversation: Conversation, message: Message) => {
    const known = conversation.messages.find(({ id }) => id === message.id);
    if (known) {
      Object.assign(known, message, { received: known.received });
      core.changed();
    }
  };
  const openByItself = (conversation: Conversation, message: Message) => {
    const action = message.actions.find(
      ({ automatic, type }) => automatic && type === "webview"
    );
    if (action && state.open && state.activeId === conversation.id) {
      panels.panel(conversation, message.id, action, "automatical");
    }
  };
  const receive = async (event: Fields) => {
    const { conversation: about, message: content, stream } = event;
    const { _id, status } = fieldsOf(about);
    const id = textOf(_id);
    const message = messageOf(content);
    if (!id || !message) {
      return;
    }
    const conversation = findConversation(state, id);
    if (!conversation) {
      await quietly(parts.visitor().fetchConversation(id));
      return;
    }
    if (isEcho(message)) {
      completeUpload(conversation, message);
      return;
    }
    const streamId = textOf(fieldsOf(stream).id);
    if (streamId) {
      streams.finish(streamId);
    }
    const known = conversation.messages.some((item) => item.id === message.id);
    const watching = state.open && state.activeId === id;
    mergeMessages(conversation, [message]);
    conversation.lastUpdatedAt = message.received;
    conversation.status = textOf(status) ?? conversation.status;
    if (!message.mine && !known) {
      typing(id, null);
      conversation.waiting += 1;
      conversation.unreadCount += 1;
      sound.notify(message);
      if (!watching) {
        talk.delivered(id, message.id);
      }
    }
    core.changed();
    if (!message.mine && !known) {
      events.messageReceived(id, message);
      openByItself(conversation, message);
    }
  };
  const follow = (event: Fields) => {
    const id = textOf(fieldsOf(event.conversation)._id) ?? "";
    const { data, role, type } = fieldsOf(event.activity);
    const conversation = findConversation(state, id);
    if (!conversation) {
      return;
    }
    const details = fieldsOf(data);
    switch (type) {
      case "typing:start": {
        if (role !== "appUser") {
          typing(id, textOf(details.name) ?? "");
        }
        break;
      }
      case "typing:stop": {
        typing(id, null);
        break;
      }
      case "conversation:read": {
        if (role === "appUser") {
          conversation.lastRead = Date.now() / 1000;
          conversation.waiting = 0;
          conversation.unreadCount = 0;
          core.changed();
        }
        break;
      }
      case "conversation:routing:queued": {
        waiting.queued(id, details);
        events.emit("conversationWithAgentRequested", { conversation: { id } });
        analytics.usage("conversationRequested");
        break;
      }
      case "conversation:routing:assigned": {
        waiting.assigned(id);
        events.emit("conversationAgentAssigned", { conversation: { id } });
        analytics.usage("conversationAssigned");
        break;
      }
      default: {
        break;
      }
    }
  };
  const update = (event: Fields) => {
    const next = conversationOf(event.conversation);
    if (!next) {
      return;
    }
    const known = findConversation(state, next.id);
    if (event.type === "conversation:removed") {
      state.conversations = state.conversations.filter(
        ({ id }) => id !== next.id
      );
      if (state.activeId === next.id) {
        state.activeId = undefined;
      }
    } else if (known) {
      const { displayName, iconUrl, lastUpdatedAt, status } = next;
      Object.assign(known, { displayName, iconUrl, lastUpdatedAt, status });
      metadata.replace(known, next.metadata);
      events.updated(known);
    } else {
      state.conversations.push(next);
    }
    core.changed();
  };
  return (event: Fields) => {
    const { type } = event;
    switch (type) {
      case "message": {
        void quietly(receive(event));
        break;
      }
      case "activity": {
        follow(event);
        break;
      }
      case "conversation:added":
      case "conversation:removed":
      case "conversation:update": {
        update(event);
        break;
      }
      case "stream.start": {
        streams.start(event);
        break;
      }
      case "link":
      case "link:cancelled":
      case "link:failed":
      case "link:matched": {
        channels.report(event);
        break;
      }
      default: {
        break;
      }
    }
  };
};
