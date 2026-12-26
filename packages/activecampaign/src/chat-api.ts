import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { cleanAddress } from "./address.js";
import { readResource, readResources } from "./resources.js";
import type { Sender } from "./resources.js";

const origin = "https://conversations.app-us1.com/";

export interface ChatEvent {
  attributes: Record<string, string>;
  id: string;
  type: string;
}
export interface OutgoingMessage {
  id: string;
  sender: Sender;
  text: string;
}
export type Answer = Record<string, string>;

interface Identity {
  account: string;
  email: string;
  signal: AbortSignal;
  visitorId: string;
}

/** Requests of the ActiveCampaign Conversations widget. */
export const createChatApi = (identity: Identity) => {
  const { account, email, signal, visitorId } = identity;
  const send = async (method: string, path: string, data?: Fields) => {
    const response = await fetch(origin + path, {
      ...(data && { body: JSON.stringify({ data }) }),
      headers: {
        accept: "application/json, text/plain, */*",
        ...(data && { "content-type": "application/json;charset=UTF-8" }),
        "x-account-id": account,
        "x-email": email,
        "x-tracking-id": visitorId,
      },
      method,
      signal,
    });
    if (!response.ok) {
      throw new Error(`Conversations request failed (${response.status})`);
    }
    return parseFields(await response.text()) ?? {};
  };
  const one = async (method: string, path: string, body?: Fields) => {
    const { data } = await send(method, path, body);
    return readResource(data);
  };

  return {
    answer: (part: string, response: Answer) =>
      send("POST", "widget/messagePartResponse", {
        attributes: { messagePartId: part, response },
      }),
    createConversation: (id: string, visitor: string) =>
      one("POST", "widget/conversations", {
        attributes: {
          additional_properties: {
            initiated_from_channel: "site",
            initiated_from_description: cleanAddress(location.href),
          },
          unread_count: 0,
          uuid: id,
        },
        id,
        relationships: { visitor: { data: { id: visitor, type: "visitors" } } },
        type: "conversations",
      }),
    async latestConversation() {
      const { data } = await send(
        "GET",
        "widget/conversations?sort=-created_at"
      );
      return readResources(data)[0];
    },
    markRead: (id: string) =>
      send("PATCH", `widget/conversations/${id}`, {
        attributes: { visitor_unread_count: 0 },
        id,
        type: "conversations",
      }),
    async messages(conversation: string, offset?: number) {
      const page = offset === undefined ? "" : `&page[offset]=${offset}`;
      const { data, included, meta } = await send(
        "GET",
        `widget/messages?include=sender&conversation=${conversation}&sort=-created_at&page[limit]=20${page}`
      );
      return {
        messages: readResources(data),
        people: readResources(included),
        total: Number(fieldsOf(fieldsOf(meta).page).total) || 0,
      };
    },
    /** A long message is stored in a file of its own. */
    async remoteText(address: string) {
      const response = await fetch(address, { signal });
      return textOf(parseFields(await response.text())?.text) ?? "";
    },
    report: (event: ChatEvent, conversation: string) =>
      send("POST", "widget/visitorEvents", {
        attributes: { event: { ...event, conversation_id: conversation } },
      }),
    sendMessage: (
      { id, sender, text }: OutgoingMessage,
      conversation: string
    ) =>
      send("POST", "widget/messages", {
        attributes: { parts: [{ id: "", properties: { text }, type: "text" }] },
        id,
        relationships: {
          conversation: { data: { id: conversation, type: "conversations" } },
          sender: { data: { id: sender.id, type: sender.type } },
        },
        type: "messages",
      }),
    settings: () => one("GET", "widget/settings"),
    async token() {
      const reply: Fields = await send("POST", "widget/jwt");
      return textOf(reply.jwt) ?? "";
    },
    visitor: () => one("POST", "widget/visitors", { attributes: { email } }),
    async welcome() {
      const { data }: { data?: Value } = await send(
        "GET",
        "widget/welcomeMessages/allMatching"
      );
      return readResources(data)[0];
    },
  };
};
export type ChatApi = ReturnType<typeof createChatApi>;
