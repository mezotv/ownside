import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFlag,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isAssistant, isAutomated, isSignal, readMessage } from "./content.js";
import type { StoredMessage } from "./content.js";
import type { Events } from "./events.js";
import type { Session } from "./session.js";
import { keys } from "./storage.js";
import type { Storage } from "./storage.js";

const typingTime = 4000;
const typingPause = 3000;

export interface HistoryEntry {
  content: Fields;
  created?: string;
  fromAgent: boolean;
}

interface Options {
  applicationId: number;
  botName: string;
  events: Events;
  /** Called when the shown messages, or a typing notice, changed. */
  onChange: () => void;
  onAgent: (message: StoredMessage) => void;
  /** A guided page ended in this conversation. */
  onArrival: (message: StoredMessage) => void;
  /** The conversation is on the sheet of the docked chat. */
  isDocked: () => boolean;
  isRead: () => boolean;
  metadata: (extra: Fields, byVisitor: boolean) => Fields;
  /** The service refused a frame that is not an ordinary message. */
  onRefused: (type: string) => void;
  onSent: (message: StoredMessage) => void;
  online: () => boolean;
  session: () => Session;
  signal: AbortSignal;
  storage: Storage;
}

/** What page handlers receive for a message. */
const describe = (value: Value): Fields =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter(
      ([name]) =>
        !["applicationId", "conversationId", "messageId"].includes(name)
    )
  );

/** Questions that the assistant offers after its last answer. */
const followUpsIn = (list: readonly StoredMessage[]) => {
  const last = list.findLast((message) => !isSignal(message));
  const reference =
    last &&
    isAssistant(last) &&
    textOf(fieldsOf(last.content.helpdeskMetadata).smart_follow_ups_reference);
  const source = reference
    ? list
        .map(({ content }) => fieldsOf(content.helpdeskMetadata))
        .find(
          (details) =>
            details.ai_agent_message_type === "smart_follow_ups" &&
            details.smart_follow_ups_reference === reference
        )
    : undefined;
  return listOf(source?.smart_follow_ups).map(fieldsOf);
};

const byTime = (one: StoredMessage, other: StoredMessage) =>
  Date.parse(one.created) - Date.parse(other.created) ||
  (one.number ?? Infinity) - (other.number ?? Infinity);

/** Messages of this visitor, and the frames that change them. */
export const createConversation = (options: Options) => {
  const { events, session, signal, storage } = options;
  const messages = new Map<string, StoredMessage>();
  let ended = false;
  let loading = false;
  let typing: string | undefined;
  let stopTyping: (() => void) | undefined;
  let typed = 0;
  let unread = 0;
  let lastStamp = 0;
  let seen: string | undefined;

  const list = () => [...messages.values()].toSorted(byTime);
  const store = (value: Value) => {
    const message = readMessage(value);
    if (message) {
      // The same message can arrive again under its number only.
      for (const [id, known] of messages) {
        if (known.number !== undefined && known.number === message.number) {
          messages.delete(id);
        }
      }
      messages.set(message.id, message);
    }
    return message;
  };
  const setTyping = (name?: string) => {
    stopTyping?.();
    stopTyping = undefined;
    if (name === undefined) {
      if (typing !== undefined) {
        typing = undefined;
        events.emit("typing:stop");
        options.onChange();
      }
      return;
    }
    const started = typing === undefined;
    typing = name;
    stopTyping = later(signal, typingTime, () => setTyping());
    if (started) {
      events.emit("typing:start");
    }
    options.onChange();
  };
  const setUnread = (count: number) => {
    if (count !== unread) {
      unread = count;
      events.emit("unreadCount", { unseenCount: count });
    }
  };
  const stamp = () => {
    // Message IDs are times, so two messages must never share one.
    lastStamp = Math.max(Date.now(), lastStamp + 1);
    return new Date(lastStamp).toISOString();
  };
  const notePending = (time = new Date().toISOString()) => {
    storage.set(keys.lastPending, time);
    storage.set(keys.lastPendingLive, options.online() ? "true" : "");
  };

  const received = (message: StoredMessage) => {
    if (message.number !== undefined) {
      storage.set(keys.lastReceived, String(message.number));
    }
    if (!isAutomated(message)) {
      storage.set(keys.lastHuman, message.created);
    }
    options.onAgent(message);
  };

  const receive = (value: Value) => {
    const isKnown = messages.has(textOf(fieldsOf(value).messageId) ?? "");
    const message = store(value);
    if (!message) {
      return;
    }
    storage.set(keys.lastMessage, message.created);
    if (!isSignal(message)) {
      if (message.fromAgent && !options.isRead()) {
        setUnread(unread + 1);
      }
      if (message.fromAgent && !isAutomated(message)) {
        // An answer always ends the typing notice, even when none was shown.
        stopTyping?.();
        stopTyping = undefined;
        typing = undefined;
        events.emit("typing:stop");
      }
    }
    events.emit("message", describe(value));
    events.emit(
      message.fromAgent ? "message:received" : "message:sent",
      describe(value)
    );
    if (signal.aborted) {
      return;
    }
    if (message.fromAgent && !isSignal(message)) {
      received(message);
    }
    options.onArrival(message);
    if (!message.fromAgent && !isKnown) {
      // The visitor wrote this in another tab.
      options.onSent(message);
    }
    options.onChange();
  };

  const transmit = (message: StoredMessage) =>
    session().send("pending-conversation-message", {
      content: message.content,
      fromAgent: message.fromAgent,
      messageId: message.id,
      senderInfo: message.fromAgent ? message.sender : null,
    });

  const add = (
    content: Fields,
    { fromAgent = false, sender = {} }: { fromAgent?: boolean; sender?: Fields }
  ) => {
    const id = stamp();
    const { metadata, ...rest } = content;
    const message: StoredMessage = {
      content: {
        ...rest,
        metadata: options.metadata(fieldsOf(metadata), !fromAgent),
      },
      created: id,
      fromAgent,
      id,
      sender,
      state: "pending",
    };
    notePending(id);
    messages.set(id, message);
    if (!transmit(message)) {
      message.state = "failed";
    }
    options.onSent(message);
    options.onChange();
    return message;
  };

  const requestHistory = () => {
    if (loading || ended) {
      return;
    }
    loading = true;
    session().send("client-history-request", {
      createdBefore: list()[0]?.created ?? new Date().toISOString(),
    });
  };

  /** Store several messages, from the history or after a reconnection. */
  const receiveAll = (source: Value, isHistory: boolean) => {
    const items = listOf(source);
    const seenBefore = storage.get(keys.lastReceived);
    if (isHistory) {
      loading = false;
      ended = items.length === 0;
    }
    const newer = items.filter((item) => {
      const message = store(item);
      return (
        seenBefore !== null &&
        message?.fromAgent &&
        !isSignal(message) &&
        (message.number ?? 0) > Number(seenBefore)
      );
    });
    for (const item of newer) {
      events.emit("message:received", describe(item));
    }
    const first = readMessage(items[0]);
    if (first) {
      storage.set(keys.lastMessage, first.created);
      if (!storage.get(keys.lastReceived) && first.number !== undefined) {
        storage.set(keys.lastReceived, String(first.number));
      }
    }
    const last = newer
      .map((item) => readMessage(item)?.number)
      .filter(isPresent);
    if (last.length > 0) {
      storage.set(keys.lastReceived, String(Math.max(...last)));
      if (!options.isRead()) {
        setUnread(unread + last.length);
      }
    }
  };
  return {
    /** Add messages that the service created from a guided page. */
    accept(value: Value, dated = true) {
      const accepted = listOf(fieldsOf(value).messages);
      for (const item of accepted) {
        const message = store(item);
        if (message && dated) {
          storage.set(keys.lastMessage, message.created);
        }
        if (message) {
          options.onArrival(message);
        }
      }
      options.onChange();
      return accepted;
    },
    capture(message: StoredMessage, value: string) {
      if (message.number === undefined) {
        return;
      }
      session().send("captured-value", {
        capturedValue: value,
        messageId: message.number,
      });
      message.content = { ...message.content, capturedValue: value };
      options.onChange();
    },
    /** Mark everything in flight as failed after a lost connection. */
    fail() {
      for (const message of messages.values()) {
        if (message.state === "pending") {
          message.state = "failed";
        }
      }
      setTyping();
    },
    get followUps() {
      return followUpsIn(list());
    },
    get: (id: string) => messages.get(id),
    /** Turn entries of a guided page into the form that the service stores. */
    history: (entries: readonly HistoryEntry[], stamped: boolean): Fields[] =>
      entries.map(({ content, created, fromAgent }) => {
        if (!stamped) {
          return { content, fromAgent };
        }
        const time = created ?? stamp();
        const number = Date.parse(time);
        return {
          applicationId: options.applicationId,
          content,
          conversationId: "",
          createdDatetime: time,
          deletedDatetime: null,
          fromAgent,
          id: number,
          messageId: String(number),
          senderInfo: fromAgent
            ? { avatarURL: null, isBot: true, name: options.botName }
            : null,
          updatedDatetime: time,
        };
      }),
    get isEmpty() {
      return list().every(({ local }) => local);
    },
    get last() {
      return list().at(-1);
    },
    get list() {
      return list().filter((message) => !isSignal(message));
    },
    markRead: () => setUnread(0),
    /** The visitor turned to the input, with this answer in view. */
    markSeen() {
      const last = list().findLast(({ fromAgent }) => fromAgent);
      if (last && last.id !== seen) {
        seen = last.id;
        storage.set(keys.lastSeen, last.created);
        session().send("message-seen", { messageSeenDate: last.created });
      }
    },
    notePending,
    onConnected() {
      const known = list();
      const counted = options.isDocked()
        ? known.filter(({ local }) => !local)
        : known;
      if (counted.length > 0) {
        session().send("client-synchronize-recent-messages-request", {
          createdBefore: new Date().toISOString(),
          excludeIds: known.map(({ number }) => number).filter(isPresent),
        });
      } else if (session().returning) {
        requestHistory();
      }
    },
    /** Apply one frame. Returns false when it belongs to another part of the chat. */
    onFrame(type: string, data: Value) {
      const source = fieldsOf(data);
      switch (type) {
        case "conversation-message": {
          receive(data);
          return true;
        }
        case "conversation-history":
        case "synchronize-recent-messages": {
          receiveAll(source.messages, type === "conversation-history");
          options.onChange();
          return true;
        }
        case "typing-activity": {
          setTyping(
            isFlag(source.isOn) && !source.isOn ? undefined : options.botName
          );
          return true;
        }
        case "binary-rating":
        case "captured-value": {
          const message = list().find(
            ({ number }) => number !== undefined && number === source.messageId
          );
          if (message) {
            message.content =
              type === "binary-rating"
                ? { ...message.content, binaryRating: source.value }
                : { ...message.content, capturedValue: source.capturedValue };
            options.onChange();
          }
          return true;
        }
        case "nack-message": {
          const refused = fieldsOf(source.data);
          const refusedType = textOf(source.type) ?? "";
          const message = messages.get(textOf(refused.messageId) ?? "");
          if (refusedType === "client-history-request") {
            loading = false;
          } else if (message) {
            message.state = "failed";
            options.onChange();
          } else {
            options.onRefused(refusedType);
          }
          return true;
        }
        default: {
          return false;
        }
      }
    },
    rate(
      message: StoredMessage,
      value: "negative" | "positive",
      reason?: string
    ) {
      session().send("binary-rating", {
        messageId: message.number,
        negativeRatingReason: reason,
        value,
      });
      message.content = { ...message.content, binaryRating: value };
      options.onChange();
    },
    requestHistory,
    /** Forget everything, for a visitor who starts again. */
    reset() {
      messages.clear();
      ended = false;
      loading = false;
      seen = undefined;
      setUnread(0);
      options.onChange();
    },
    retry(id: string) {
      const message = messages.get(id);
      if (message?.state === "failed") {
        message.state = transmit(message) ? "pending" : "failed";
        options.onChange();
      }
    },
    send: (content: Fields) => add(content, {}),
    /** Add something the store says, such as a campaign the visitor answers. */
    sendAsAgent: (content: Fields, sender: Fields = {}) =>
      add(content, {
        fromAgent: true,
        sender: {
          avatarURL: null,
          isBot: true,
          name: options.botName,
          ...sender,
        },
      }),
    setTyping,
    /** Show something the store said outside of the conversation. */
    showLocal(content: Fields, sender: Fields) {
      const id = stamp();
      messages.set(id, {
        content,
        created: id,
        fromAgent: true,
        id,
        local: true,
        sender,
        state: "delivered",
      });
      options.onChange();
    },
    /** Tell the agents that the visitor writes, at most every three seconds. */
    typed() {
      if (Date.now() - typed >= typingPause) {
        typed = Date.now();
        session().send("typing-activity-shopper", {});
      }
    },
    get typing() {
      return typing;
    },
    get unread() {
      return unread;
    },
  };
};
export type Conversation = ReturnType<typeof createConversation>;
