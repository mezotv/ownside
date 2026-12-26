import type { ConversationSummary } from "@ownside/widget/conversation-list";

import type { Core } from "./core.js";
import type { Customization } from "./customization.js";
import type { Conversation } from "./records.js";
import { unreadOf } from "./state.js";

/** Describe a conversation for the list. */
export const summarize = (
  { config, labels, locale }: Core,
  customization: Customization,
  conversation: Conversation
): ConversationSummary => {
  const list = customization.part("conversationList");
  const last = conversation.messages.at(-1);
  const seconds = conversation.lastUpdatedAt ?? conversation.createdAt ?? 0;
  const time = new Date(seconds * 1000);
  const today = time.toDateString() === new Date().toDateString();
  const picture = conversation.iconUrl;
  const date = time.toLocaleDateString(locale(), {
    dateStyle: "medium",
  });
  const { hidden } = customization.part("conversationList", "avatar");
  return {
    id: conversation.id,
    time: seconds * 1000,
    title: conversation.displayName ?? (config.title || labels.untitled),
    unread: unreadOf(conversation) > 0 || conversation.unreadCount > 0,
    ...(hidden !== true && picture && { avatar: picture }),
    ...(list.hideMessagePreview !== true &&
      last && {
        preview: last.text || last.media?.name || last.items[0]?.title || "",
      }),
    ...(list.hideTimestamp !== true && {
      detail: today
        ? time.toLocaleTimeString(locale(), { timeStyle: "short" })
        : date,
    }),
    ...(list.groupByTimestamp === true && { group: date }),
  };
};
