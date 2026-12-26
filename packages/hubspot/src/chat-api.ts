import type { Fields } from "@ownside/core/values";

/** Settings of the page for the chat, as in HubSpot's `hsConversationsSettings`. */
export interface ChatSettings {
  /** Put the CSS in an adopted style sheet, for a strict content policy. */
  avoidInlineStyles?: boolean;
  disableAttachment?: boolean;
  /** Only with `inlineEmbedSelector`. */
  disableInitialInputFocus?: boolean;
  /** Emit `emailCaptured`, which carries the email address. */
  enableEmailCapturedEvent?: boolean;
  enableWidgetCookieBanner?: boolean | "ON_EXIT_INTENT" | "ON_WIDGET_LOAD";
  hideNewThreadLink?: boolean;
  hideScrollToButton?: boolean;
  identificationEmail?: string;
  /** From HubSpot's visitor identification API. */
  identificationToken?: string;
  /** Show the chat in this element rather than over the page. */
  inlineEmbedSelector?: string;
  isFullscreen?: boolean;
  /** Pass false to wait for `HubSpotConversations.widget.load()`. */
  loadImmediately?: boolean;
  notificationAudio?: string;
  shouldHideChatOnPrint?: boolean;
}

export type ChatEvent =
  | "contactAssociated"
  | "conversationClosed"
  | "conversationStarted"
  | "emailCaptured"
  | "inputStaging"
  | "inputTextChanged"
  | "messageInputStateChanged"
  | "quickLinkButtonClick"
  | "quickReplyButtonClick"
  | "sdkCloseButtonClick"
  | "unreadConversationCountChanged"
  | "userInteractedWithWidget"
  | "userSelectedThread"
  | "widgetClosed"
  | "widgetHidden"
  | "widgetLoaded";
export type ChatListener = (detail: Fields) => void;

/** HubSpot's `HubSpotConversations` global. */
export interface Conversations {
  /** Forget the visitor of the chat. */
  clear: (options?: { resetWidget?: boolean }) => void;
  /** Write notes about ignored calls to the console. */
  debug: (isOn: boolean) => void;
  off: (event: ChatEvent, listener: ChatListener) => void;
  on: (event: ChatEvent, listener: ChatListener) => void;
  resetAndReloadWidget: () => void;
  widget: {
    close: () => void;
    load: (options?: { widgetOpen?: boolean }) => void;
    open: () => void;
    openToArticle: (articleId: number | string) => void;
    openToCategory: (categoryId: number | string) => void;
    openToKnowledgeBase: () => void;
    refresh: (options?: {
      openToNewThread?: boolean;
      setIdentification?: boolean;
    }) => void;
    remove: () => void;
    setInputText: (text: string, sendsMessage?: boolean) => void;
    status: () => { loaded: boolean; pending: boolean };
    updateEntryUrlMetadata: (page?: {
      description?: string;
      title?: string;
    }) => void;
  };
}

export const chatEvents = () => {
  let listeners: { event: string; listener: ChatListener }[] = [];
  return {
    emit(event: string, detail: Fields) {
      // `off` makes a new list, so that a listener may remove itself.
      for (const entry of listeners) {
        if (entry.event === event) {
          entry.listener(detail);
        }
      }
    },
    off(event: ChatEvent, listener: ChatListener) {
      listeners = listeners.filter(
        (entry) => entry.event !== event || entry.listener !== listener
      );
    },
    on(event: ChatEvent, listener: ChatListener) {
      listeners = [...listeners, { event, listener }];
    },
  };
};
export type ChatEvents = ReturnType<typeof chatEvents>;
