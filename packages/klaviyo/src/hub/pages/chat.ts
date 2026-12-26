import { element } from "@ownside/widget/dom";

import { isMobile } from "../../forms/device.js";
import { readProduct } from "../../recommendations/products.js";
import { buildComposer } from "../chat/composer.js";
import { followKeyboard } from "../chat/keyboard.js";
import { buildLog } from "../chat/log.js";
import type { PageContext } from "../context.js";
import { buildGoods } from "../goods.js";
import { box } from "../parts.js";
import { activeProduct } from "../shops/shop.js";
import { buildLogin } from "./login.js";

/** What the visitor looks at in the store. */
const drawActive = ({ hub, signal }: PageContext) => {
  const product = activeProduct();
  return product.id && !isMobile()
    ? box(
        "k-chat-product",
        buildGoods(hub, signal, readProduct(product), {
          isCard: true,
          layout: "horizontal",
          origin: {
            more: { "Conversation ID": hub.chat.ticketId },
            place: "Chat",
          },
          reads: true,
        })
      )
    : undefined;
};

/** The conversation of the visitor with the store. */
export const buildChat = (context: PageContext) => {
  const { hub, setTitle, signal } = context;
  const { chat, say, session, settings } = hub;
  setTitle(say("customerHub.tabs.chat"));
  if (!settings.showsChatTo(session.standing)) {
    queueMicrotask(() => hub.replace("/"));
    return box("");
  }
  chat.view(signal);
  if (!chat.canChat) {
    return box(
      "",
      buildLogin(context, {
        label: say("customerHub.chat.authCollectionMessage.helpText"),
      })
    );
  }
  chat.changes.listen(signal, () => chat.sendWaiting());
  const node = element(
    "div",
    { class: "k-chat" },
    drawActive(context),
    buildLog(context, chat),
    buildComposer(context, chat)
  );
  if (isMobile()) {
    followKeyboard(node, signal);
  }
  return node;
};
