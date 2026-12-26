import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";
import { openModal } from "@ownside/widget/modal";

import { blocksText } from "./blocks.js";
import {
  authorName,
  idOf,
  partsOf,
  reactionsOf,
  unreadConversations,
} from "./data.js";
import type { Services } from "./services.js";
import { button, content, reactions, row } from "./ui.js";

const postStyle = 1;
const limit = 3;

const isPost = (conversation: Fields) =>
  partsOf(conversation).length === 1 &&
  partsOf(conversation)[0]?.message_style === postStyle;

/** Show unread conversations beside the launcher while the messenger is closed. */
export const createNotifications = (services: Services) => {
  const { data, labels, navigate, overlay, session } = services;
  let node: HTMLElement | undefined;
  let post: { close: () => void; id: string } | undefined;
  let hidden = false;
  const dismissed = new Set<string>();

  const clear = () => {
    node?.remove();
    node = undefined;
    post?.close();
    post = undefined;
  };
  const dismiss = (ids: readonly string[]) => {
    for (const id of ids) {
      dismissed.add(id);
    }
    void session.read("/conversations/dismiss", { conversation_ids: [...ids] });
    clear();
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    draw();
  };
  const openPost = (conversation: Fields) => {
    const id = idOf(conversation.id);
    if (post?.id === id) {
      return;
    }
    post?.close();
    const message = partsOf(conversation)[0] ?? {};
    const { choices, selected } = reactionsOf(message.reactions_reply);
    const view = openModal(
      overlay(),
      element(
        "article",
        { class: "rich post" },
        element("strong", {}, authorName(fieldsOf(message.author))),
        content(message.blocks),
        choices.length
          ? reactions(choices, selected, ({ index }) => {
              void session.read(`/conversations/${id}/react`, {
                reaction_index: index,
              });
            })
          : null,
        message.reply_type === "text"
          ? button(labels.message, () => {
              post = undefined;
              view.dispose();
              navigate({
                id,
                origin: "Notification Click",
                view: "conversation",
              });
            })
          : null
      ),
      {
        closeLabel: labels.dismiss,
        label: labels.notification,
        onDismiss() {
          post = undefined;
          dismiss([id]);
        },
      }
    );
    post = { close: view.dispose, id };
  };
  const drawChat = (conversation: Fields) => {
    const id = idOf(conversation.id);
    const last = partsOf(conversation).at(-1) ?? {};
    return row(authorName(fieldsOf(last.author)), blocksText(last.blocks), () =>
      navigate({ id, origin: "Notification Click", view: "conversation" })
    );
  };
  const draw = () => {
    const waiting = unreadConversations(data).filter((conversation) => {
      const first = partsOf(conversation)[0] ?? {};
      return (
        !dismissed.has(idOf(conversation.id)) &&
        conversation.dismissed !== true &&
        textOf(first.delivery_option) !== "badge"
      );
    });
    if (hidden || !waiting.length) {
      clear();
      return;
    }
    const chats = waiting.filter((item) => !isPost(item));
    const first = waiting.find(isPost);
    if (first) {
      openPost(first);
    }
    node?.remove();
    node = undefined;
    if (chats.length) {
      const close = iconButton("close", labels.dismiss, "icon dismiss");
      close.addEventListener("click", () =>
        dismiss(chats.map((item) => idOf(item.id)))
      );
      node = element(
        "div",
        {
          "aria-label": labels.notification,
          "aria-live": "polite",
          class: "notifications surface enter",
          role: "region",
        },
        ...chats.slice(0, limit).map(drawChat),
        close
      );
      overlay().root.append(node);
    }
  };
  return {
    clear,
    draw,
    /** A new part makes a dismissed conversation visible again. */
    renew: (id: string) => dismissed.delete(id),
    setHidden(next: boolean) {
      hidden = next;
      draw();
    },
  };
};
