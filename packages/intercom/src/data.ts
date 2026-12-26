import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** IDs arrive as text or as numbers. */
export const idOf = (value: Value) => (isPresent(value) ? String(value) : "");
export const rowsOf = (value: Value) => listOf(value).map(fieldsOf);

/** Parts of a conversation, starting with its first message. */
export const partsOf = (conversation: Fields): Fields[] => {
  const nested = fieldsOf(conversation.conversation_parts).conversation_parts;
  const first = fieldsOf(conversation.conversation_message);
  return [
    ...(first.id ? [{ ...first, id: `message-${idOf(first.id)}` }] : []),
    ...rowsOf(nested ?? conversation.conversation_parts),
  ];
};
export const isOwn = (part: Fields) => {
  const author = fieldsOf(part.author);
  return author.is_self === true || author.type === "user";
};
export const authorName = (author: Fields) =>
  textOf(author.first_name) ?? textOf(author.name) ?? "";
export const pictureOf = (author: Fields) => {
  const { avatar } = author;
  const nested = fieldsOf(avatar);
  return (
    textOf(avatar) ??
    textOf(nested.square_128) ??
    textOf(fieldsOf(nested.image_urls).square_128)
  );
};
export const secondsOf = (value: Value) => {
  const seconds = numberOf(value) ?? Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
};
/** Newest activity of a conversation in milliseconds. */
export const updatedAt = (conversation: Fields) =>
  secondsOf(conversation.updated_at) ??
  Math.max(
    0,
    ...partsOf(conversation).map((part) => secondsOf(part.created_at) ?? 0)
  );
export const lastAdminPart = (conversation: Fields) =>
  partsOf(conversation).findLast((part) => fieldsOf(part.author).is_admin);

export const reactionsOf = (reply: Value) => {
  const { reaction_index, reaction_set } = fieldsOf(reply);
  return {
    choices: rowsOf(reaction_set).map((item) => ({
      index: numberOf(item.index) ?? 0,
      text: textOf(item.unicode_emoticon) ?? "",
    })),
    selected: numberOf(reaction_index),
  };
};

export interface Data {
  app: Fields;
  checklists: Fields[];
  /** State of the realtime connections as a reply reports it. */
  connection: {
    connectionState: string;
    ablyConnectionState: string;
    lastMessageType: string;
    lastMessageReceivedAt: number;
    lastNewCommentReceivedAt: number;
    nexusConnectionState?: string;
  };
  conversations: Map<string, Fields>;
  features: Fields;
  help: Fields;
  home: Fields | undefined;
  launcher: Fields;
  /** Conversations with all of their parts. A list only has the newest ones. */
  loaded: Set<string>;
  news: Fields[];
  newsfeedId: Value;
  open: Fields;
  /** Request ID of the last time the messenger opened. */
  openRequestId: string | undefined;
  ping: Fields;
  /** The visitor is at the page right now. */
  present: boolean;
  portals: Fields;
  ticketTypes: Fields[];
  tickets: Fields[];
  /** The session of this page ended, and only a new page load starts another. */
  outdated: boolean;
  user: Fields;
}

/** Keep the state of one realtime connection, and the state of both together. */
export const setConnection = (
  { connection }: Data,
  name: "ably" | "nexus",
  state: "connected" | "disconnected"
) => {
  if (name === "ably") {
    connection.ablyConnectionState = state;
  } else {
    connection.nexusConnectionState = state;
  }
  connection.connectionState =
    connection.nexusConnectionState === "connected" ||
    connection.ablyConnectionState === "connected"
      ? "connected"
      : "disconnected";
};

/** What the messenger knows. Service answers are merged into it. */
export const createData = (): Data => ({
  app: {},
  checklists: [],
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  connection: {
    connectionState: "initialising",
    ablyConnectionState: "initialising",
    lastMessageType: "NONE",
    lastMessageReceivedAt: 0,
    lastNewCommentReceivedAt: 0,
  },
  conversations: new Map(),
  features: {},
  help: {},
  home: undefined,
  launcher: {},
  loaded: new Set(),
  news: [],
  newsfeedId: undefined,
  open: {},
  openRequestId: undefined,
  outdated: false,
  ping: {},
  portals: {},
  present: false,
  ticketTypes: [],
  tickets: [],
  user: {},
});

/** Merge a conversation and return its ID. */
export const remember = (data: Data, value: Value) => {
  const conversation = fieldsOf(value);
  const id = idOf(conversation.id);
  if (id) {
    data.conversations.set(id, {
      ...data.conversations.get(id),
      ...conversation,
    });
  }
  return id;
};
/** Merge a conversation from a list, and tell whether it has parts that are new here. */
export const rememberListed = (data: Data, value: Value) => {
  const conversation = fieldsOf(value);
  const id = idOf(conversation.id);
  const known = data.conversations.get(id);
  if (!known || !data.loaded.has(id)) {
    remember(data, conversation);
    return false;
  }
  const had = new Set(partsOf(known).map((part) => idOf(part.id)));
  remember(data, {
    ...conversation,
    conversation_message: known.conversation_message,
    conversation_parts: known.conversation_parts,
  });
  return partsOf({ ...conversation, conversation_message: undefined }).some(
    (part) => !had.has(idOf(part.id))
  );
};
/** Conversations, newest first. */
export const orderedConversations = ({ conversations }: Data) =>
  [...conversations.values()].toSorted(
    (left, right) => updatedAt(right) - updatedAt(left)
  );
const recentTime = 43_200_000;
/** The newest conversation that the visitor may still continue. */
export const continuable = (data: Data) =>
  orderedConversations(data).find((conversation) => {
    const last = partsOf(conversation).at(-1);
    const time = secondsOf(last?.created_at) ?? 0;
    return (
      Date.now() - time < recentTime &&
      conversation.prevent_end_user_replies !== true
    );
  });
export const unreadConversations = ({ conversations }: Data) =>
  [...conversations.values()].filter((item) => item.read === false);
/** Replace an item with the same ID, or add it. */
export const upsertRow = (rows: readonly Fields[], row: Fields) =>
  rows.some((item) => idOf(item.id) === idOf(row.id))
    ? rows.map((item) => (idOf(item.id) === idOf(row.id) ? row : item))
    : [...rows, row];
/** Role names come with a suffix that no other field uses. */
export const roleOf = (value: Value) =>
  (textOf(value) ?? "visitor").replace(/_role$/u, "");

/** How content was started, as Intercom numbers it. */
export const triggers = { code: 7, email: 8, link: 3 } as const;
