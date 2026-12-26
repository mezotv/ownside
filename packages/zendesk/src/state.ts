import type { Fields } from "@ownside/core/values";

import type { Conversation, Message } from "./records.js";
import type { Credentials } from "./rest.js";

export interface PreConversation {
  title: string;
  subtitle: string;
  icon?: string | undefined;
  prompts: string[];
  hideComposer: boolean;
}
export type Screen = "list" | "log" | "forms" | "pre";

export interface State {
  activeId: string | undefined;
  conversations: Conversation[];
  /** Set while the service makes a user or a conversation. */
  creating: boolean;
  credentials: Credentials;
  failed: boolean;
  /** Values for the next conversation or message. */
  fields: Map<string, string | number | boolean>;
  hasMore: boolean;
  loaded: boolean;
  metadata: Fields | undefined;
  open: boolean;
  /** Name and metadata for the conversation that the greeting starts. */
  planned: { displayName?: string; metadata?: Fields } | undefined;
  screen: Screen;
  /** Conversations that the visitor looked at, and how many messages they saw. */
  seen: Map<string, number>;
  socketToken: string | undefined;
  tags: string[] | undefined;
  userMetadata: Fields | undefined;
}
export const createState = (): State => ({
  activeId: undefined,
  conversations: [],
  creating: false,
  credentials: {},
  failed: false,
  fields: new Map(),
  hasMore: false,
  loaded: false,
  metadata: undefined,
  open: false,
  planned: undefined,
  screen: "log",
  seen: new Map(),
  socketToken: undefined,
  tags: undefined,
  userMetadata: undefined,
});

export const activeOf = (state: State) =>
  state.conversations.find(({ id }) => id === state.activeId);
export const findConversation = (state: State, id: string | undefined) =>
  state.conversations.find((conversation) => conversation.id === id);

/** Messages of others that the visitor has not seen. */
export const unreadMessages = ({ lastRead, messages }: Conversation) =>
  messages.filter(
    ({ mine, received, state }) =>
      !mine && !state && received > (lastRead ?? -Infinity)
  );
export const unreadOf = (conversation: Conversation) =>
  conversation.lastRead === undefined && conversation.waiting > 0
    ? conversation.waiting
    : unreadMessages(conversation).length;

export const unreadTotal = ({ conversations }: State, many: boolean) =>
  conversations.reduce(
    (sum, item) => sum + (many ? item.unreadCount : unreadOf(item)),
    0
  );

const activity = ({ createdAt, lastUpdatedAt }: Conversation) =>
  lastUpdatedAt ?? createdAt ?? 0;
export const newestFirst = (conversations: readonly Conversation[]) =>
  conversations.toSorted((left, right) => activity(right) - activity(left));

const byTime = (left: Message, right: Message) =>
  left.received - right.received;
/** Add messages, or replace those that are already there. */
export const mergeMessages = (
  conversation: Conversation,
  messages: readonly Message[]
) => {
  const ids = new Set(messages.map(({ id }) => id));
  conversation.messages = [
    ...conversation.messages.filter(({ id }) => !ids.has(id)),
    ...messages,
  ].toSorted(byTime);
};

/** A time for a message that the service did not confirm yet. */
export const nextTime = (conversation: Conversation) => {
  const now = Date.now() / 1000;
  const last = conversation.messages.at(-1)?.received ?? 0;
  return now - last <= 180 ? Math.max(last + 0.001, 0) : now;
};
