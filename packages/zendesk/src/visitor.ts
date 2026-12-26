import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";
import { openFaye } from "./faye.js";
import type { Faye, LineState } from "./faye.js";
import type { Metadata } from "./metadata.js";
import { conversationOf, messageOf } from "./records.js";
import type { Conversation, Message } from "./records.js";
import type { Answer } from "./rest.js";
import { ServiceError } from "./service-error.js";
import { findConversation, mergeMessages, newestFirst } from "./state.js";

export interface NewConversation {
  displayName?: string | undefined;
  iconUrl?: string | undefined;
  metadata?: Fields | undefined;
  message?: { text: string; metadata?: Fields };
  /** Data signed by the campaign that led to the conversation. */
  signed?: string | undefined;
  intent?: string | undefined;
}
export interface VisitorSetup {
  metadata: Metadata;
  onEvent: (event: Fields) => void;
  onState: (state: LineState) => void;
  /** Runs when the current visitor ends. The next one may follow at once. */
  onEnd: (replaced: boolean) => void;
}
const pageSize = 10;

const intentOf = ({ intent, message, signed }: NewConversation) => {
  if (intent) {
    return intent;
  }
  if (message) {
    return "message:appUser";
  }
  return signed ? "proactiveMessaging" : "conversation:start";
};

/** Describe a conversation as the service wants it when it starts. */
const contentsOf = (
  { displayName, iconUrl, message, metadata }: NewConversation,
  merged: Fields
): Fields => {
  const all = { ...merged, ...metadata };
  return {
    ...(displayName && { displayName }),
    ...(iconUrl && { iconUrl }),
    ...(Object.keys(all).length > 0 && { metadata: all }),
    ...(message && {
      messages: [
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          type: "text",
          text: message.text,
          ...(message.metadata && { metadata: message.metadata }),
        },
      ],
    }),
  };
};

/** The visitor, their conversations and the line to the service. */
export const createVisitor = (core: Core, setup: VisitorSetup) => {
  const { config, events, identity, rest, state, store } = core;
  let line: Faye | undefined;
  let working: Promise<void> | undefined;

  const visitorPath = (part = "") =>
    `/appusers/${state.credentials.userId ?? ""}${part}`;
  const brandFilter = () =>
    config.filterBrand && config.brandId !== undefined
      ? { "filter[brandId]": String(config.brandId) }
      : {};
  const exists = () => {
    const { jwt, sessionToken, userId, viaPage } = state.credentials;
    return Boolean(userId && (sessionToken || jwt || viaPage));
  };

  const adopt = (reply: Fields) => {
    const user = fieldsOf(reply.appUser);
    const userId = textOf(user._id);
    if (!userId) {
      throw new Error("The service sent no visitor");
    }
    const token = textOf(reply.sessionToken);
    const { jwt, viaPage } = state.credentials;
    state.credentials.userId = userId;
    store.writeVisitor("appUserId", userId);
    if (token && !jwt && !viaPage) {
      state.credentials.sessionToken = token;
      store.writeVisitor("sessionToken", token);
    }
    for (const name of ["givenName", "surname", "email"] as const) {
      const value = textOf(user[name]);
      if (value) {
        store.writeVisitor(name, value);
      }
    }
    const properties = fieldsOf(user.properties);
    if (!state.userMetadata && Object.keys(properties).length) {
      state.userMetadata = properties;
    }
  };
  const adoptConversations = (reply: Fields) => {
    const known = new Map(
      state.conversations.map((conversation) => [conversation.id, conversation])
    );
    for (const next of listOf(reply.conversations)
      .map(conversationOf)
      .filter(isPresent)) {
      const current = known.get(next.id);
      if (current) {
        const { complete, hasPrevious, messages } = current;
        Object.assign(current, { ...next, complete, hasPrevious, messages });
        mergeMessages(current, next.messages);
      } else {
        known.set(next.id, next);
      }
    }
    state.conversations = [...known.values()];
    state.hasMore = fieldsOf(reply.conversationsPagination).hasMore === true;
    state.loaded = true;
  };

  const createUser = async (request: NewConversation) => {
    const contents = contentsOf(request, setup.metadata.own());
    const { signed } = request;
    const { data } = await rest.send({
      body: {
        client: identity.describe(),
        intent: intentOf(request),
        locale: core.locale(),
        ...(signed && { signedCampaignData: signed }),
        ...(Object.keys(contents).length > 0 && {
          conversation: {
            client: identity.describe(),
            type: "personal",
            ...contents,
          },
        }),
        ...(state.userMetadata && { properties: state.userMetadata }),
      },
      method: "POST",
      path: "/appusers",
      protects: "create_appuser",
    });
    adopt(data);
    adoptConversations(data);
    return state.conversations.at(-1);
  };
  const createConversation = async (request: NewConversation) => {
    const { signed } = request;
    const { data } = await rest.send({
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      body: {
        client: identity.describe(),
        type: "personal",
        intent: intentOf(request),
        ...(signed && { signedCampaignData: signed }),
        ...contentsOf(request, setup.metadata.own()),
      },
      method: "POST",
      path: visitorPath("/conversations"),
      protects: "create_conversation",
      query: brandFilter(),
    });
    adoptConversations({
      conversations: [data.conversation],
      conversationsPagination: { hasMore: state.hasMore },
    });
    return findConversation(
      state,
      textOf(fieldsOf(data.conversation)._id) ?? ""
    );
  };
  /** Start a conversation, and make a visitor first when there is none. */
  const start = async (request: NewConversation = {}) => {
    state.creating = true;
    try {
      const created = await (exists()
        ? createConversation(request)
        : createUser(request));
      if (!created) {
        throw new Error("Conversation creation failed.");
      }
      if (state.open) {
        events.emit("conversationStarted", {
          conversation: { id: created.id },
        });
      }
      return created;
    } finally {
      state.creating = false;
    }
  };

  const forget = (
    names: readonly Parameters<typeof store.writeVisitor>[0][]
  ) => {
    for (const name of names) {
      store.forgetVisitor(name);
    }
  };
  /** End the current visitor in this browser. */
  const end = (keepName = false, replaced = false) => {
    line = undefined;
    working = undefined;
    setup.onEnd(replaced);
    state.activeId = undefined;
    state.conversations = [];
    state.credentials = {};
    state.failed = false;
    state.hasMore = false;
    state.loaded = false;
    state.screen = "log";
    state.seen.clear();
    state.socketToken = undefined;
    setup.metadata.clear();
    forget([
      "appUserId",
      "conversationStartedAt",
      "sessionToken",
      ...(keepName ? [] : (["email", "givenName", "surname"] as const)),
    ]);
  };

  const restore = async () => {
    try {
      const { data } = await rest.send({
        path: visitorPath(),
        query: brandFilter(),
      });
      adopt(data);
      adoptConversations(data);
    } catch (error) {
      if (error instanceof ServiceError && error.status === 401) {
        end(false, true);
        await start();
        return;
      }
      throw error;
    }
  };
  /** Know the visitor and their conversations. Runs once at a time. */
  const prepare = async (request?: NewConversation) => {
    working ??= (async () => {
      try {
        if (!exists()) {
          await start(request);
        } else if (!state.loaded) {
          await restore();
        }
        if (!state.conversations.length) {
          await start(request);
        }
      } finally {
        working = undefined;
      }
    })();
    await working;
  };

  const proof = (): Fields => {
    const { jwt, sessionToken, userId } = state.credentials;
    const signedProof = jwt ? { jwt } : { sessionToken };
    return {
      appId: config.appId,
      appUserId: userId,
      ...(state.socketToken
        ? { websocketToken: state.socketToken }
        : signedProof),
    };
  };
  const renewSocketToken = async () => {
    const { data } = await rest.send({
      method: "POST",
      path: visitorPath("/websocket/token"),
    });
    state.socketToken = textOf(data.token);
  };
  const refreshConversations = async () => {
    const { data } = await rest.send({
      path: visitorPath(),
      query: brandFilter(),
    });
    adoptConversations(data);
    core.changed();
  };

  /** Load the messages of a conversation, or the ones before a time. */
  const loadMessages = async (conversation: Conversation, before?: number) => {
    const { data } = await rest.send({
      path: `/conversations/${conversation.id}/messages`,
      ...(before !== undefined && { query: { before: String(before) } }),
    });
    mergeMessages(
      conversation,
      listOf(data.messages).map(messageOf).filter(isPresent)
    );
    conversation.hasPrevious = data.hasPrevious === true;
    conversation.complete = true;
    if (!store.readVisitor("conversationStartedAt")) {
      store.writeVisitor("conversationStartedAt", String(Date.now()));
    }
    core.changed();
  };

  return {
    adopt,
    adoptConversations,
    /** Open the line to the service. A second call does nothing. */
    connect() {
      const { userId } = state.credentials;
      if (line || !userId) {
        return;
      }
      line = openFaye({
        channel: `/sdk/apps/${config.appId}/appusers/${userId}`,
        endpoint: `${rest.base}/sc/faye`,
        ext: proof,
        onEvent: setup.onEvent,
        onGap: () => {
          void quietly(refreshConversations());
        },
        onState: setup.onState,
        renew: async () => {
          await (state.credentials.viaPage
            ? renewSocketToken()
            : core.recovery().refresh?.());
        },
        signal: core.visit(),
      });
    },
    end,
    exists,
    async fetchConversation(id: string) {
      const { data } = await rest.send({ path: `/conversations/${id}` });
      const found = conversationOf(data.conversation);
      if (!found) {
        throw new Error("Conversation not found");
      }
      const messages: Message[] = listOf(data.messages)
        .map(messageOf)
        .filter(isPresent);
      const known = findConversation(state, id);
      const conversation = known ?? found;
      if (!known) {
        state.conversations.push(found);
      }
      mergeMessages(conversation, messages);
      conversation.hasPrevious = data.hasPrevious === true;
      core.changed();
      return conversation;
    },
    /** Ten conversations from an offset, from memory when they are there. */
    async fetchPage(offset: number) {
      const ordered = newestFirst(state.conversations);
      if (
        ordered.length > offset &&
        (ordered.length >= offset + pageSize || !state.hasMore)
      ) {
        return {
          hasMore: state.hasMore || ordered.length > offset + pageSize,
          page: ordered.slice(offset, offset + pageSize),
        };
      }
      const { data }: Answer = await rest.send({
        path: visitorPath("/conversations"),
        query: { ...(offset && { offset: String(offset) }), ...brandFilter() },
      });
      const page = listOf(data.conversations)
        .map(conversationOf)
        .filter(isPresent);
      adoptConversations(data);
      const hasMore = fieldsOf(data.conversationsPagination).hasMore === true;
      return { hasMore, page };
    },
    loadMessages,
    prepare,
    reconnect: () => line?.reconnect(),
    renewSocketToken,
    start,
    startedAt: () =>
      numberOf(Number(store.readVisitor("conversationStartedAt"))),
    async updateUser(properties?: Fields) {
      if (exists()) {
        await rest.send({
          body: properties ? { properties } : { locale: core.locale() },
          method: "PUT",
          path: visitorPath(),
        });
      }
    },
    visitorPath,
  };
};
export type Visitor = ReturnType<typeof createVisitor>;
