import type { Hub } from "../context.js";
import { box, button } from "../parts.js";
import { readStarters } from "./starters.js";

const source = "widget_conversation_starter";

/** Questions above the button of the hub that start a chat. */
export const buildQuickStarters = (hub: Hub, onPick: () => void) => {
  const { chat } = hub;
  const starters = readStarters(hub);
  if (
    starters.length === 0 ||
    !chat.canChat ||
    chat.ticketId ||
    chat.isFinding
  ) {
    return;
  }
  return box(
    "k-quick",
    ...starters.map((starter) =>
      button(starter.text, {
        className: "kl-hub-chat-prompt-button",
        onClick: () => {
          const { followUps, position, text } = starter;
          if (followUps.length > 0) {
            chat.choose({ ...starter, source });
          } else if (!chat.isBusy) {
            void chat.send({ content: text, context: { source }, position });
          }
          onPick();
        },
      })
    )
  );
};
