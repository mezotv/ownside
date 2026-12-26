import { later } from "@ownside/core/client";

import { ChatSession } from "./chat-session.js";
import { chatStyles, frameStyles, webFont } from "./chat-styles.js";
import { createChatView } from "./chat-view.js";
import type { ChatLabels } from "./labels.js";
import { labelsFor } from "./translations.js";
import type { Service } from "./visitor.js";

export type { ChatLabels } from "./labels.js";

export interface ChatOptions {
  /** Seconds to wait before showing the chat. */
  delay?: number;
  /** Replace texts. The others follow the visitor's language. */
  labels?: Partial<ChatLabels>;
  /** Load the font of the original widget from Google. Defaults to false. */
  webFont?: boolean;
}

interface ChatContext {
  account: string;
  email: () => string;
  onEmail: (email: string) => void;
  options: ChatOptions;
  signal: AbortSignal;
  visitorId: string;
}

const addSheet = (target: Document, rules: string) => {
  // A sheet only works in the document whose window created it.
  const { defaultView } = target;
  if (!defaultView) {
    return;
  }
  const sheet = new defaultView.CSSStyleSheet();
  sheet.replaceSync(rules);
  target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
  return sheet;
};

const viewportId = "conversations-meta-viewport-tag";

/** The frame around the chat, with the IDs and classes that site CSS may target. */
const createShell = (signal: AbortSignal) => {
  const wrap = document.createElement("div");
  wrap.id = "conversations-wrap";
  wrap.className = "conversations-wrap-hidden";
  const frame = document.createElement("iframe");
  frame.id = "conversations-iframe";
  frame.title = "Conversations";
  frame.srcdoc = "<!DOCTYPE html><html><head></head><body></body></html>";
  const sheet = addSheet(document, frameStyles);
  const viewport = document.createElement("meta");
  viewport.id = viewportId;
  viewport.name = "viewport";
  viewport.content = "initial-scale=1, maximum-scale=1";
  wrap.append(frame);
  const remove = () => {
    viewport.remove();
    wrap.remove();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (item) => item !== sheet
    );
  };
  signal.addEventListener("abort", remove, { once: true });
  return {
    frame,
    remove,
    /** Fit the welcome message, or return to the size of the launcher. */
    resize(width: number, height: number) {
      const fits = width > 0 && height > 0;
      wrap.style.height = fits ? `${height + 108}px` : "";
      wrap.style.maxWidth = fits ? `${width + 40}px` : "";
      wrap.style.width = fits ? "100%" : "";
    },
    setOpen(open: boolean) {
      wrap.classList.toggle("conversations-wrap-open", open);
      wrap.classList.toggle("conversations-wrap-closed", !open);
      if (open) {
        document.head.append(viewport);
      } else {
        viewport.remove();
      }
    },
    show(side: "left" | "right") {
      wrap.classList.add(`conversations-wrap-bottom-${side}`);
      wrap.classList.remove("conversations-wrap-hidden");
    },
    wrap,
  };
};
export type Shell = ReturnType<typeof createShell>;

const start = (context: ChatContext, shell: Shell) => {
  const { account, onEmail, options, signal, visitorId } = context;
  const { contentDocument } = shell.frame;
  if (!contentDocument) {
    return;
  }
  shell.setOpen(false);
  addSheet(contentDocument, chatStyles);
  if (options.webFont) {
    const link = contentDocument.createElement("link");
    link.rel = "stylesheet";
    link.href = webFont;
    contentDocument.head.append(link);
  }
  const labels: ChatLabels = { ...labelsFor(), ...options.labels };
  const session = new ChatSession({
    account,
    email: context.email(),
    onEmail,
    onSettings(settings, availability, current) {
      if (!availability.visible) {
        shell.remove();
        return;
      }
      shell.show(settings.side);
      return createChatView({
        labels,
        page: contentDocument,
        session: current,
        settings,
        shell,
        signal,
      });
    },
    signal,
    visitorId,
  });
  session.start();
};

/** Show the chat window after the configured delay. */
export const startConversations = (context: ChatContext): Service => {
  const { options, signal } = context;
  let shell: Shell | undefined;
  let active = true;
  const applyActive = () =>
    shell?.wrap.classList.toggle("conversations-disabled", !active);
  later(signal, options.delay ? options.delay * 1000 : 1, () => {
    const created = createShell(signal);
    shell = created;
    applyActive();
    created.frame.addEventListener("load", () => start(context, created), {
      once: true,
      signal,
    });
    document.body.append(created.wrap);
  });
  return {
    update(enabled) {
      active = enabled;
      applyActive();
    },
  };
};
