import type { Fields } from "@ownside/analytics-js/values";

import type { CustomerIoClient } from "./client.js";
import type { Messaging } from "./in-app/messaging.js";
import type { InboxMessage } from "./in-app/types.js";

/** Topics that start like this belong to Customer.io's own inbox button. */
const reserved = "_cio";

const createItem = (
  client: CustomerIoClient,
  { inbox }: Messaging,
  message: InboxMessage
) => {
  const { deliveryId, expiry, queueId } = message;
  return {
    expiresAt: expiry ? new Date(expiry) : undefined,
    markDeleted: () => inbox.remove(queueId),
    markOpened: () => inbox.setOpened(queueId, true),
    markUnopened: () => inbox.setOpened(queueId, false),
    messageId: queueId,
    opened: message.opened === true,
    properties: message.properties,
    sentAt: new Date(message.sentAt),
    topics: message.topics ?? [],
    /** Report a click. The name says which part of the message it was. */
    trackClick: (actionName?: string) => {
      if (deliveryId) {
        const metric: Fields = { deliveryId, metric: "clicked" };
        if (actionName !== undefined) {
          metric.actionName = actionName;
        }
        void client.track("Report Delivery Event", metric);
      }
    },
    type: message.type ?? "",
  };
};
export type InboxItem = ReturnType<typeof createItem>;

/** Keep the wanted topics, the newest message first. */
const select = (messages: InboxMessage[], wanted: readonly string[]) => {
  const wantsReserved = wanted.some((topic) => topic.startsWith(reserved));
  return messages
    .filter(({ topics = [] }) => {
      const isReserved = topics.some((topic) => topic.startsWith(reserved));
      return (
        (!isReserved || wantsReserved) &&
        (wanted.length === 0 || topics.some((topic) => wanted.includes(topic)))
      );
    })
    .toSorted(
      (one, other) =>
        new Date(other.sentAt).getTime() - new Date(one.sentAt).getTime()
    );
};

/** The inbox for a page that draws its own list. */
export const createInbox = (
  client: CustomerIoClient,
  messaging: Messaging,
  topics: readonly string[]
) => {
  const list = async () => select(await messaging.inbox.list(), topics);
  const describe = (messages: InboxMessage[]) =>
    messages.map((message) => createItem(client, messaging, message));
  return {
    messages: async () => describe(await list()),
    /** Get the new list after every change. The result stops it. */
    onUpdates: (listener: (messages: InboxItem[]) => void) =>
      messaging.session.events.on("messageInboxUpdated", (messages) => {
        try {
          listener(describe(select(messages, topics)));
        } catch (error) {
          console.error("Error processing inbox updates:", error);
        }
      }),
    total: async () => {
      const messages = await list();
      return messages.length;
    },
    totalUnopened: async () => {
      const messages = await list();
      return messages.filter(({ opened }) => opened !== true).length;
    },
  };
};
export type Inbox = ReturnType<typeof createInbox>;
