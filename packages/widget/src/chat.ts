import { createComposer } from "./composer.js";
import { createConversationList } from "./conversation-list.js";
import { element } from "./dom.js";
import { createForm } from "./form.js";
import type { FormOptions } from "./form.js";
import { createHost } from "./host.js";
import { englishLabels } from "./labels.js";
import type { ChatLabels } from "./labels.js";
import { createLauncher } from "./launcher.js";
import { createMessageList } from "./message-list.js";
import type { ChatMessage, MessageAction } from "./message-list.js";
import { createPanel } from "./panel.js";
import { createPictures } from "./pictures.js";
import type { Theme } from "./theme.js";

export type { ConversationSummary } from "./conversation-list.js";
export type { ChatLabels } from "./labels.js";
export type {
  ChatMessage,
  MessageAction,
  MessageCard,
  MessageField,
  MessageFile,
} from "./message-list.js";
export type { RichContent } from "./rich-text.js";
export type { Theme } from "./theme.js";

export interface ChatHandlers {
  onOpen?: () => void;
  onClose?: () => void;
  /** The visitor asked to close the panel. Return true to replace the default. */
  onCloseRequest?: () => boolean;
  /** The visitor pressed the launcher. Return true to replace the default toggle. */
  onLauncher?: () => boolean;
  onSend: (text: string) => void;
  onInput?: (text: string) => void;
  onFiles?: (files: readonly File[]) => void;
  onAction?: (message: ChatMessage, action: MessageAction) => void;
  /** The visitor answered the field of a message. */
  onField?: (message: ChatMessage, value: string) => void;
  onBack?: () => void;
  onSelectConversation?: (id: string) => void;
  onCreateConversation?: () => void;
}

export interface ChatPosition {
  side?: "left" | "right";
  horizontal?: number;
  vertical?: number;
}

export interface ChatOptions extends ChatHandlers {
  id: string;
  title: string;
  subtitle?: string;
  labels?: Partial<ChatLabels>;
  launcher?: boolean;
  launcherText?: string;
  position?: ChatPosition;
  /** Extra trusted CSS shipped with the calling package. Never pass remote CSS. */
  styles?: string;
  theme?: Theme;
  zIndex?: number;
  maxLength?: number;
  dir?: "ltr" | "rtl";
  lang?: string;
  parent?: Element;
}

interface OpenRequests {
  setOpen?: (open: boolean, moveFocus: boolean) => void;
}

/** A complete chat surface. The caller owns the protocol and the message data. */
export const createChat = (options: ChatOptions) => {
  const labels: ChatLabels = { ...englishLabels, ...options.labels };
  const { dir, id, lang, parent, styles, theme, zIndex } = options;
  const host = createHost({
    id,
    ...(dir && { dir }),
    ...(lang && { lang }),
    ...(parent && { parent }),
    ...(styles && { styles }),
    ...(theme && { theme }),
    ...(zIndex !== undefined && { zIndex }),
  });
  let open = false;
  let visible = true;
  let launcherVisible = options.launcher ?? true;
  let form: ReturnType<typeof createForm> | undefined;
  let view: "messages" | "conversations" | "form" | "sheet" = "messages";

  // The launcher and panel request a change before the function that applies it exists.
  const requests: OpenRequests = {};
  const launcher = createLauncher(host, {
    closeLabel: labels.close,
    onToggle() {
      if (!options.onLauncher?.()) {
        requests.setOpen?.(!open, true);
      }
    },
    openLabel: labels.open,
    ...(options.launcherText && { text: options.launcherText }),
    unreadLabel: labels.unread,
  });
  const pictures = createPictures();
  const panel = createPanel(
    host,
    {
      backLabel: labels.back,
      closeLabel: labels.closePanel ?? labels.close,
      onBack: () => options.onBack?.(),
      onClose() {
        if (!options.onCloseRequest?.()) {
          requests.setOpen?.(false, true);
        }
      },
      title: options.title,
      ...(options.subtitle && { subtitle: options.subtitle }),
    },
    pictures
  );
  // Read the panel before the launcher, as they appear on screen.
  launcher.element.before(panel.element);
  const messages = createMessageList(
    panel.body,
    labels,
    (message, action) => options.onAction?.(message, action),
    (message, value) => options.onField?.(message, value),
    pictures
  );
  const sheet = element("div", { class: "sheet", hidden: true });
  panel.body.append(sheet);
  const { onCreateConversation } = options;
  const conversations = createConversationList(panel.body, labels, {
    ...(onCreateConversation && { onCreate: onCreateConversation }),
    onSelect: (conversation) => options.onSelectConversation?.(conversation),
  });
  const { onFiles, onInput } = options;
  const composer = createComposer(panel.footer, {
    attachLabel: labels.attach,
    label: labels.message,
    ...(options.maxLength !== undefined && { maxLength: options.maxLength }),
    ...(onFiles && { onFiles }),
    ...(onInput && { onInput }),
    onSend: options.onSend,
    placeholder: labels.placeholder,
    sendLabel: labels.send,
  });

  const setOpen = (next: boolean, moveFocus: boolean) => {
    if (next === open || (next && !visible)) {
      return;
    }
    open = next;
    panel.setOpen(next, moveFocus);
    launcher.setOpen(next);
    if (next) {
      messages.scrollToEnd();
      options.onOpen?.();
    } else {
      options.onClose?.();
    }
  };
  requests.setOpen = setOpen;

  const showView = (next: typeof view) => {
    view = next;
    messages.element.hidden = next !== "messages";
    composer.setVisible(next === "messages");
    conversations.setVisible(next === "conversations");
    sheet.hidden = next !== "sheet";
    if (next !== "sheet") {
      sheet.replaceChildren();
    }
    if (next !== "form") {
      form?.dispose();
      form = undefined;
    }
  };
  const applyVisibility = () => {
    launcher.setVisible(visible && launcherVisible);
    host.element.hidden = !visible;
  };
  const setPosition = ({ horizontal, side, vertical }: ChatPosition) => {
    const { dataset, style } = host.element;
    if (side) {
      dataset.side = side;
    }
    if (horizontal !== undefined && Number.isFinite(horizontal)) {
      style.setProperty("--ownside-side", `${horizontal}px`);
    }
    if (vertical !== undefined && Number.isFinite(vertical)) {
      style.setProperty("--ownside-bottom", `${vertical}px`);
    }
  };
  setPosition(options.position ?? {});
  applyVisibility();

  return {
    /** Put a control beside the close button. */
    addHeaderTool: panel.addTool,
    close: () => setOpen(false, false),
    composer,
    dispose() {
      open = false;
      form?.dispose();
      composer.dispose();
      panel.dispose();
      launcher.dispose();
      host.dispose();
      pictures.clear();
    },
    host,
    get isOpen() {
      return open;
    },
    get isVisible() {
      return visible;
    },
    messages,
    /** Scripted calls leave focus alone. Pass true after a visitor action. */
    open: (moveFocus = false) => setOpen(true, moveFocus),
    setAvatars: panel.setAvatars,
    setBack: panel.setBack,
    /** Without this the panel has no close button and ignores Escape. */
    setClosable: panel.setClosable,
    setConversations: conversations.set,
    setCreatable: conversations.setCreatable,
    setHeading: panel.setHeading,
    /** Let the launcher close something that the calling package shows beside it. */
    setLauncherDismiss: launcher.setDismiss,
    setLauncherText: launcher.setText,
    setLauncherVisible(next: boolean) {
      launcherVisible = next;
      applyVisibility();
    },
    setNotice: panel.setNotice,
    setPosition,
    setTheme: host.setTheme,
    setUnread: launcher.setUnread,
    setVisible(next: boolean) {
      visible = next;
      if (!next) {
        setOpen(false, false);
      }
      applyVisibility();
    },
    showConversations: () => showView("conversations"),
    showForm(
      settings: Omit<FormOptions, "errorLabel" | "submitLabel"> & {
        submitLabel?: string;
      }
    ) {
      showView("messages");
      showView("form");
      form = createForm(panel.body, {
        errorLabel: labels.formError,
        fields: settings.fields,
        onSubmit: settings.onSubmit,
        submitLabel: settings.submitLabel ?? labels.submit,
      });
    },
    showMessages: () => showView("messages"),
    /** Replace the messages with other content until another view is shown. */
    showSheet(...content: Node[]) {
      showView("sheet");
      sheet.replaceChildren(...content);
    },
    get view() {
      return view;
    },
  };
};

export type Chat = ReturnType<typeof createChat>;
