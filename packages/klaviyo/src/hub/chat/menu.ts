import { fieldsOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { PageContext } from "../context.js";
import { box, iconButton } from "../parts.js";
import { openPopover } from "../popover.js";
import { quietly } from "../quietly.js";

interface Entry {
  isDisabled?: boolean;
  onClick: () => void;
  text: string;
}

const listEntries = ({ hub }: PageContext): Entry[] => {
  const { chat, say, session, settings } = hub;
  const entries: Entry[] = [];
  if (session.token && (!settings.isShopify || settings.usesCodes)) {
    entries.push({
      onClick: () => {
        const isChatOnly = settings.isChatOnly(session.standing);
        session.signOut();
        hub.go(isChatOnly ? "/chat" : "/");
      },
      text: say("customerHub.profile.logout"),
    });
  }
  if (chat.ticketId && !chat.isClosed) {
    entries.push({
      isDisabled: chat.isThinking,
      onClick: () => {
        void quietly(chat.close());
      },
      text: say("customerHub.chat.endConversation"),
    });
  }
  const closing = chat.messages.find(
    ({ kind }) => kind === "conversation_closed"
  );
  if (
    chat.isClosed &&
    fieldsOf(closing?.context.aiMetadata).isDeliveredToThirdParty === true
  ) {
    entries.push({
      onClick: () => chat.drop(),
      text: say("customerHub.chat.startNewConversation_Hn4Tz"),
    });
  }
  return entries;
};

/** What the visitor can do with the conversation as a whole. */
export const buildMenu = (context: PageContext) => {
  const { hub, signal } = context;
  const node = box("k-contents");
  let shown = "";
  const update = () => {
    const entries = listEntries(context);
    const state = JSON.stringify(entries);
    if (state === shown) {
      return;
    }
    shown = state;
    if (entries.length === 0) {
      node.replaceChildren();
      return;
    }
    const toggle = iconButton(
      "more",
      hub.say("customerHub.aria.label.conversationOptions_Jt6Rb"),
      () => {
        const { close } = openPopover(
          signal,
          toggle,
          box(
            "k-menu",
            ...entries.map(({ isDisabled = false, onClick, text }) => {
              const item = element(
                "button",
                {
                  class: "kl-hub-unstyled-button k-menu-item",
                  disabled: isDisabled,
                  type: "button",
                },
                text
              );
              item.addEventListener("click", () => {
                close();
                onClick();
              });
              return item;
            })
          ),
          { isAtEnd: true }
        );
      }
    );
    toggle.setAttribute("aria-haspopup", "dialog");
    node.replaceChildren(toggle);
  };
  hub.chat.changes.listen(signal, update);
  update();
  return node;
};
