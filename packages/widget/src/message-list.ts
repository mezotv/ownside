import { element } from "./dom.js";
import { isSameField, renderField } from "./message-field.js";
import type { FieldView, MessageField } from "./message-field.js";
import { createPictures } from "./pictures.js";
import type { Pictures } from "./pictures.js";
import { renderContent } from "./rich-text.js";
import type { RichContent } from "./rich-text.js";
import { safeLink, safeMedia } from "./urls.js";

export type { MessageField } from "./message-field.js";

export interface MessageAction {
  id: string;
  label: string;
  /** Accessible name, when the label alone does not say what the button does. */
  name?: string;
  /** Open this link instead of reporting the action. */
  url?: string;
  /** Mark a choice the visitor already made. */
  selected?: boolean;
}
export interface MessageFile {
  name: string;
  url: string;
  image?: boolean;
  /** Draw this smaller copy and link to the file itself. */
  preview?: string;
  /** Show playback controls instead of a link. */
  audio?: boolean;
}
export interface MessageCard {
  title: string;
  description?: string;
  image?: string;
  actions?: readonly MessageAction[];
  /** Turn the title into a button that reports this action. */
  open?: MessageAction;
}
export interface ChatMessage {
  id: string;
  /** A hook for the styles of the calling package. */
  kind?: string;
  author: "visitor" | "agent" | "system";
  name?: string;
  /** Picture of the author, drawn beside the name. */
  avatar?: string;
  /** Letters shown in place of a missing picture. */
  initials?: string;
  /** Milliseconds since the epoch. Messages are ordered by this value. */
  time?: number;
  content?: RichContent;
  files?: readonly MessageFile[];
  actions?: readonly MessageAction[];
  cards?: readonly MessageCard[];
  /** Element of the calling package, such as a form. It keeps its state when the message is drawn again. */
  body?: HTMLElement;
  /** Ask for one line of text inside the message. */
  field?: MessageField;
  status?: "sending" | "sent" | "read" | "failed";
}

export interface MessageListLabels {
  log: string;
  typing: (name: string) => string;
  status: Record<NonNullable<ChatMessage["status"]>, string>;
}

/** Remove everything, and detach pictures so that they can be used again. */
const empty = (parent: HTMLElement) => {
  for (const image of parent.querySelectorAll("img")) {
    image.remove();
  }
  parent.replaceChildren();
};

/** Set the hook for styles, or remove it. */
const mark = (node: HTMLElement, kind: string | undefined) => {
  if (kind === undefined) {
    delete node.dataset.kind;
  } else {
    node.dataset.kind = kind;
  }
};

interface Entry {
  field?: FieldView | undefined;
  message: ChatMessage;
  node: HTMLLIElement;
}

const renderFile = (file: MessageFile, pictures: Pictures) => {
  const href = safeMedia(file.url) ?? safeLink(file.url);
  if (!href) {
    return element("span", {}, file.name);
  }
  if (file.audio) {
    return element("audio", {
      "aria-label": file.name,
      controls: true,
      preload: "none",
      src: href,
    });
  }
  const link = element(
    "a",
    {
      class: "file",
      rel: "noopener noreferrer nofollow",
      target: "_blank",
    },
    file.image
      ? pictures.draw(safeMedia(file.preview ?? "") ?? href, {
          alt: file.name,
        })
      : file.name
  );
  // Checked above. Unlike other links, a file can be a local blob.
  link.setAttribute("href", href);
  return link;
};

const renderAuthor = (
  name: string | undefined,
  avatar: string | undefined,
  pictures: Pictures,
  initials?: string
) => {
  const source = safeMedia(avatar ?? "");
  const letters = initials
    ? element(
        "span",
        { "aria-hidden": "true", class: "avatar initials" },
        initials
      )
    : undefined;
  return element(
    "div",
    { class: "author" },
    source ? pictures.draw(source, { name: "avatar" }) : letters,
    name
  );
};

const renderActions = (
  actions: readonly MessageAction[],
  onAction: (action: MessageAction) => void
) =>
  element(
    "div",
    { class: "actions" },
    ...actions.map((action) => {
      if (action.url) {
        return element(
          "a",
          {
            "aria-label": action.name,
            href: action.url,
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
          action.label
        );
      }
      const button = element(
        "button",
        {
          "aria-label": action.name,
          "aria-pressed":
            action.selected === undefined ? undefined : String(action.selected),
          type: "button",
        },
        action.label
      );
      button.addEventListener("click", () => onAction(action));
      return button;
    })
  );

const renderTitle = (
  { open, title }: MessageCard,
  onAction: (action: MessageAction) => void
) => {
  if (!open) {
    return element("strong", {}, title);
  }
  const button = element(
    "button",
    { "aria-label": open.name, class: "title", type: "button" },
    title
  );
  button.addEventListener("click", () => onAction(open));
  return button;
};

const renderCard = (
  card: MessageCard,
  onAction: (action: MessageAction) => void
) => {
  const { actions, description, image } = card;
  return element(
    "div",
    { class: "card" },
    image
      ? element("img", { alt: "", loading: "lazy", src: image })
      : undefined,
    renderTitle(card, onAction),
    description ? element("p", {}, description) : undefined,
    actions?.length ? renderActions(actions, onAction) : undefined
  );
};

/** Give the focus back to what replaced the element that had it. */
const refocus = (
  active: Element | null,
  { field, message: { body } }: Entry,
  last: FieldView | undefined
) => {
  if (active instanceof HTMLElement && body?.contains(active)) {
    active.focus({ preventScroll: true });
  } else if (active && field && last && isSameField(field, last)) {
    if (active === last.input) {
      field.input.focus({ preventScroll: true });
    } else if (active === last.submit) {
      field.submit?.focus({ preventScroll: true });
    }
  }
};
const activeBeside = (node: Element) => {
  const root = node.getRootNode();
  return root instanceof ShadowRoot
    ? root.activeElement
    : document.activeElement;
};

export const createMessageList = (
  container: HTMLElement,
  labels: MessageListLabels,
  onAction: (message: ChatMessage, action: MessageAction) => void,
  onField?: (message: ChatMessage, value: string) => void,
  pictures = createPictures()
) => {
  const log = element("ol", {
    "aria-label": labels.log,
    "aria-live": "polite",
    "aria-relevant": "additions",
    class: "log",
    role: "log",
  });
  const typing = element("div", {
    class: "typing",
    hidden: true,
    role: "status",
  });
  const node = element("div", { class: "messages" }, log, typing);
  container.append(node);
  const entries = new Map<string, Entry>();
  const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

  const detailOf = ({ author, status, time }: ChatMessage) =>
    [
      time === undefined || author === "system" ? "" : clock.format(time),
      status && author === "visitor" ? labels.status[status] : "",
    ].filter(Boolean);
  const draw = (entry: Entry) => {
    const { body } = entry.message;
    body?.remove();
    empty(entry.node);
    const { actions, author, avatar, cards, content, field } = entry.message;
    const { files, name, status } = entry.message;
    entry.node.className = `message ${author}${status === "failed" ? " failed" : ""}`;
    const parts: Node[] = [];
    if (author === "agent" && (name || avatar)) {
      parts.push(renderAuthor(name, avatar, pictures, entry.message.initials));
    }
    if (content || files?.length) {
      parts.push(
        element(
          "div",
          { class: "bubble" },
          content && renderContent(content),
          ...(files ?? []).map((file) => renderFile(file, pictures))
        )
      );
    }
    const select = (action: MessageAction) => onAction(entry.message, action);
    if (actions?.length) {
      parts.push(renderActions(actions, select));
    }
    if (cards?.length) {
      parts.push(
        element(
          "div",
          { class: "cards" },
          ...cards.map((card) => renderCard(card, select))
        )
      );
    }
    if (body) {
      parts.push(body);
    }
    const submit = (value: string) => onField?.(entry.message, value);
    entry.field = field && renderField(field, submit, entry.field);
    if (entry.field) {
      parts.push(entry.field.element);
    }
    const detail = detailOf(entry.message);
    if (detail.length) {
      parts.push(element("div", { class: "meta" }, detail.join(" · ")));
    }
    entry.node.replaceChildren(...parts);
  };

  // Keep the rendered order separate from the DOM so lookups stay typed.
  let ordered: Entry[] = [];
  const place = (entry: Entry) => {
    const time = entry.message.time ?? Infinity;
    const others = ordered.filter((other) => other !== entry);
    const found = others.findIndex(
      (other) => (other.message.time ?? Infinity) > time
    );
    const index = found === -1 ? others.length : found;
    if (ordered[index] !== entry) {
      const next = others[index];
      if (next) {
        next.node.before(entry.node);
      } else {
        log.append(entry.node);
      }
    }
    ordered = others.toSpliced(index, 0, entry);
  };

  const upsert = (message: ChatMessage) => {
    // Follow new messages only while the reader is already at the end.
    const follow =
      container.scrollHeight - container.scrollTop - container.clientHeight <
        80 || message.author === "visitor";
    const known = entries.get(message.id);
    const entry = known ?? {
      message,
      node: element("li", { "data-id": message.id, "data-kind": message.kind }),
    };
    if (entry.message.kind !== message.kind) {
      mark(entry.node, message.kind);
    }
    entry.message = message;
    entries.set(message.id, entry);
    const active = activeBeside(entry.node);
    const { field } = entry;
    draw(entry);
    place(entry);
    refocus(active, entry, field);
    if (follow) {
      container.scrollTop = container.scrollHeight;
    }
  };

  const remove = (id: string) => {
    const known = entries.get(id);
    if (known) {
      empty(known.node);
      known.node.remove();
    }
    ordered = ordered.filter((entry) => entry.message.id !== id);
    return entries.delete(id);
  };

  return {
    clear() {
      entries.clear();
      ordered = [];
      empty(log);
      typing.hidden = true;
    },
    element: node,
    get: (id: string) => entries.get(id)?.message,
    get messages() {
      return ordered.map((entry) => entry.message);
    },
    remove,
    /** Replace a local placeholder once the service assigns the real ID. */
    rename(from: string, message: ChatMessage) {
      if (from !== message.id) {
        remove(from);
      }
      upsert(message);
    },
    scrollToEnd() {
      container.scrollTop = container.scrollHeight;
    },
    /** Show who is writing, or what they are doing when a text is given. */
    setTyping(name: string | null, text?: string) {
      typing.hidden = name === null;
      typing.textContent = name === null ? "" : (text ?? labels.typing(name));
    },
    upsert,
  };
};

export type MessageList = ReturnType<typeof createMessageList>;
