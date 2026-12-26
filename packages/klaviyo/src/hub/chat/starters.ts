import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";

import type { Hub } from "../context.js";
import type { Starter } from "./conversation.js";

const most = 3;

/** What the store says before a conversation starts. */
export const welcomeText = ({ settings }: Hub) =>
  (
    textOf(fieldsOf(settings.localized.webChat).welcomeMessage) ||
    settings.text("webChat", "welcomeMessage")
  )?.trim();

/** Questions of the merchant that a visitor can start the chat with. */
export const readStarters = ({ settings }: Hub): Omit<Starter, "source">[] => {
  const agent = settings.section("aiAgentSettings");
  if (!settings.hasAgent || agent.areConversationStartersEnabled !== true) {
    return [];
  }
  return listOf(agent.conversationStarters)
    .slice(0, most)
    .map((value, position) => {
      const { followUps, text } = fieldsOf(value);
      return {
        followUps: listOf(followUps).filter(isText).slice(0, most),
        position,
        text: (isText(value) ? value : textOf(text)) ?? "",
      };
    })
    .filter(({ text }) => Boolean(text.trim()));
};
