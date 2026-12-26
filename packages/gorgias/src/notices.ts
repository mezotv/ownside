import { later } from "@ownside/core/client";
import { iconButton } from "@ownside/widget/dom";

import type { App } from "./app.js";

/** Lines above the page that stay while the page is drawn again. */
export const createNotices = (current: () => App, signal: AbortSignal) => {
  let own = "";
  let shown = "";
  let cancel: (() => void) | undefined;
  const set = (text: string) => {
    cancel?.();
    cancel = undefined;
    own = text;
  };
  const clear = () => {
    if (own) {
      set("");
      current().refresh();
    }
  };
  return {
    clear,
    /** Show the notice of an event, or else what the page has to say. */
    draw(fallback: string) {
      const text = own || fallback;
      if (text === shown) {
        return;
      }
      shown = text;
      const { chat, texts } = current();
      chat.setNotice(text);
      if (own) {
        const close = iconButton("close", texts.app("close"));
        close.addEventListener("click", clear);
        chat.host.root.querySelector(".notice")?.append(close);
      }
    },
    /** Without a time the notice stays until the visitor closes it. */
    show(text: string, lasting?: number) {
      set(text);
      if (lasting !== undefined) {
        cancel = later(signal, lasting, clear);
      }
      current().refresh();
    },
  };
};
export type Notices = ReturnType<typeof createNotices>;
