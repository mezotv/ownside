import type { Fields } from "@ownside/core/values";

import { summaryOf } from "./records.js";
import type { Conversation, Message } from "./records.js";
import { createId } from "./wire.js";

export interface ZendeskEvent {
  id: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  type: string;
  payload?: Fields;
}
export type ZendeskListener = (event: ZendeskEvent) => void;

/** Names for `zE("messenger:on", …)` and the event type that each one reports. */
export const eventTypes = {
  articleBrowserClicked: "articleBrowserClicked",
  articleClicked: "articleClicked",
  close: "messagingClosed",
  conversationAgentAssigned: "conversationAgentAssigned",
  conversationClicked: "conversationClicked",
  conversationExtensionDisplayed: "conversationExtensionDisplayed",
  conversationExtensionOpened: "conversationExtensionOpened",
  conversationOpened: "conversationOpened",
  conversationStarted: "conversationStarted",
  conversationUpdated: "conversationUpdated",
  conversationWithAgentRequested: "conversationWithAgentRequested",
  formShown: "formShown",
  formSubmitted: "formSubmitted",
  hide: "messagingHidden",
  messageReceived: "messageReceived",
  messagesShown: "messagesShown",
  newConversationButtonClicked: "newConversationButtonClicked",
  open: "messagingOpened",
  postbackButtonClicked: "postbackButtonClicked",
  preConversationShown: "preConversationShown",
  proactiveMessageClicked: "proactiveMessageClicked",
  proactiveMessageDisplayed: "proactiveMessageDisplayed",
  show: "messagingShown",
  sourcesClosed: "sourcesClosed",
  sourcesOpened: "sourcesOpened",
} as const;
export type EventName = keyof typeof eventTypes;
export const isEventName = (name: string): name is EventName =>
  Object.hasOwn(eventTypes, name);

const roleOf = ({ mine }: Message) => (mine ? "user" : "business");

/** Events that carry their details before their type. */
const detailsFirst = new Set<EventName>([
  "conversationAgentAssigned",
  "conversationClicked",
  "conversationExtensionDisplayed",
  "conversationExtensionOpened",
  "conversationWithAgentRequested",
  "formShown",
  "formSubmitted",
  "proactiveMessageClicked",
  "proactiveMessageDisplayed",
]);

/** Listeners of the page. They stay registered while consent changes. */
export const createEvents = () => {
  const listeners = new Map<EventName, Set<ZendeskListener>>();
  const counters = new Set<(count: number) => void>();
  /** Events that count once however often the view asks for them. */
  const recent = new Set<string>();
  /** Browsers may reorder short timers, so the events wait in a line. */
  const waiting: (() => void)[] = [];
  const deliver = () => {
    try {
      waiting.shift()?.();
    } catch (error) {
      globalThis.reportError?.(error);
    }
  };
  const emit = (name: EventName, payload?: Fields) => {
    const type = eventTypes[name];
    const event: ZendeskEvent = {
      createdAt: Date.now(),
      id: createId(),
      // Page code that lists the fields finds them in Zendesk's order.
      ...(detailsFirst.has(name) ? { payload: {}, type } : { type }),
      ...(payload && { payload }),
    };
    for (const listener of listeners.get(name) ?? []) {
      waiting.push(() => listener(event));
      setTimeout(deliver, 0);
    }
  };
  const once = (key: string, task: () => void) => {
    if (!recent.has(key)) {
      recent.add(key);
      queueMicrotask(() => recent.delete(key));
      task();
    }
  };
  return {
    clear() {
      listeners.clear();
      counters.clear();
    },
    count(value: number) {
      for (const counter of counters) {
        counter(value);
      }
    },
    counters,
    emit,
    listen(name: EventName, listener: ZendeskListener) {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return () => {
        set.delete(listener);
      };
    },
    messageReceived(conversationId: string, message: Message) {
      const tests = message.metadata["zen:aiAgents:test"];
      emit("messageReceived", {
        conversation: { id: conversationId },
        message: {
          id: message.id,
          receivedAt: Math.round(message.received * 1000),
          role: roleOf(message),
          source: { type: message.source.type },
          ...(tests !== undefined && {
            metadata: { "zen:aiAgents:test": tests },
          }),
        },
      });
    },
    messagesShown(conversationId: string, messages: readonly Message[]) {
      emit("messagesShown", {
        conversation: { id: conversationId },
        messages: messages.map((message) =>
          // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
          ({
            id: message.id,
            role: roleOf(message),
            received: message.received,
          })
        ),
      });
    },
    opened(id: string | null, status: string | null) {
      once(`conversation:${id}`, () =>
        emit("conversationOpened", { conversation: { id, status } })
      );
    },
    preConversationShown(key: string) {
      once(`pre:${key}`, () => emit("preConversationShown"));
    },
    updated: (conversation: Conversation) =>
      emit("conversationUpdated", { conversation: summaryOf(conversation) }),
  };
};
export type Events = ReturnType<typeof createEvents>;
