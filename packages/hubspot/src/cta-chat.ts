import { every } from "@ownside/core/client";

import type { Conversations } from "./chat-api.js";
import { isMobileBrowser } from "./cta-config.js";
import { addStyle, node } from "./dom.js";

/** The part of HubSpot's chat that calls to action must know to stay clear of it. */
export interface ChatPage {
  HubSpotConversations?: Conversations;
  hsConversationsOnReady?: (() => void)[];
}
const chatId = "hubspot-messages-iframe-container";
const offsetId = "web-interactives-conversations-bottom-banner-offset";

/** Keep floating buttons and bottom banners clear of HubSpot's chat. */
export const followChat = (
  page: ChatPage,
  setMargin: (height: number) => void,
  signal: AbortSignal
) => {
  const begin = () => {
    if (signal.aborted) {
      return;
    }
    const styles = new AbortController();
    signal.addEventListener("abort", () => styles.abort(), {
      once: true,
      signal: styles.signal,
    });
    page.HubSpotConversations?.on("userInteractedWithWidget", () => {
      if (isMobileBrowser()) {
        styles.abort();
      }
    });
    const stop = every(signal, 400, () => {
      const chat = document.querySelector<HTMLElement>(`#${chatId}`);
      if (!chat) {
        return;
      }
      stop();
      if (!styles.signal.aborted) {
        addStyle(
          "web-interactives-conversations-override",
          `#${chatId}{z-index:9990!important}`,
          styles.signal
        );
      }
      const observer = new ResizeObserver((entries) => {
        // A taller chat is open, and covers the button on purpose.
        if (entries.some(({ contentRect }) => contentRect.height < 220)) {
          setMargin(chat.clientHeight);
        }
      });
      observer.observe(chat);
      signal.addEventListener("abort", () => observer.disconnect(), {
        once: true,
      });
      setMargin(chat.clientHeight);
    });
  };
  if (page.HubSpotConversations) {
    begin();
  } else {
    page.hsConversationsOnReady = [
      ...(page.hsConversationsOnReady ?? []),
      begin,
    ];
  }
  let offset: HTMLStyleElement | undefined;
  const clearOffset = () => offset?.remove();
  signal.addEventListener("abort", clearOffset, { once: true });
  return {
    clearOffset,
    /** Move the chat above a banner at the bottom of the page. */
    setOffset(height: number) {
      clearOffset();
      offset = node(
        "style",
        { id: offsetId },
        `html:not(.hs-messages-widget-open) #${chatId}:not(.hs-messages-lightbox-expanded){margin-bottom:${height}px!important}html.hs-messages-widget-open:not(.hs-messages-mobile) #${chatId}:not(.hs-messages-lightbox-expanded){z-index:10000!important}`
      );
      document.head.append(offset);
    },
  };
};
