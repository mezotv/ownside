import { createAnswer, createTextComposer } from "./chat-composer.js";
import { createCaptureForm } from "./chat-form.js";
import type { ChatSession } from "./chat-session.js";
import type { Shell } from "./conversations.js";
import { createBuilder, icons, isLight, linkText, readColor } from "./dom.js";
import type { Builder } from "./dom.js";
import type { ChatLabels } from "./labels.js";
import type { Message, Part, Settings, Welcome } from "./resources.js";

interface ViewOptions {
  labels: ChatLabels;
  page: Document;
  session: ChatSession;
  settings: Settings;
  shell: Shell;
  signal: AbortSignal;
}

const groupWindow = 30 * 60 * 1000;
/** Join messages that one person sent within half an hour. */
const groupMessages = (messages: readonly Message[]) => {
  const groups: [Message, ...Message[]][] = [];
  for (const message of messages) {
    const last = groups.at(-1)?.at(-1);
    if (
      last?.sender.id === message.sender.id &&
      message.createdAt - last.createdAt < groupWindow
    ) {
      groups.at(-1)?.push(message);
    } else {
      groups.push([message]);
    }
  }
  return groups;
};

const setChildren = (parent: Element, children: readonly Element[]) => {
  const current = [...parent.children];
  // Moving a node would drop its focus, so leave an unchanged list alone.
  if (
    current.length !== children.length ||
    current.some((node, index) => node !== children[index])
  ) {
    parent.replaceChildren(...children);
  }
};

/** Keep an element until the value it shows changes. */
const createCache = () => {
  const entries = new Map<string, { node: HTMLElement; state: string }>();
  return (id: string, state: string, build: () => HTMLElement) => {
    const known = entries.get(id);
    if (known?.state === state) {
      return known.node;
    }
    const node = build();
    entries.set(id, { node, state });
    return node;
  };
};

const createMessages = (
  builder: Builder,
  { labels, session, settings }: ViewOptions
) => {
  const { make } = builder;
  const color = readColor(settings.color);
  const cachedMessage = createCache();
  const cachedGroup = createCache();
  const list = make("div", "");
  list.role = "log";
  list.style.display = "contents";

  const buildPart = (message: Message, part: Part) => {
    if (part.type === "text") {
      return make("div", "widget_message", linkText(builder, part.text ?? ""));
    }
    if (part.type === "question") {
      return make("div", "widget_message", [
        make("div", "", linkText(builder, part.question)),
        part.answered
          ? make("div", "widget_messages_submitted", [part.answer])
          : undefined,
      ]);
    }
    return make("div", "widget_message", [
      createCaptureForm(builder, labels, part, color, (values) =>
        session.submitForm(message.id, part, values)
      ),
    ]);
  };
  const buildMessage = (message: Message) =>
    cachedMessage(message.id, JSON.stringify(message.parts), () =>
      make(
        "div",
        "",
        message.parts
          .filter((part) => part.type !== "text" || part.text)
          .map((part) => buildPart(message, part))
      )
    );

  const buildGroup = (group: readonly [Message, ...Message[]]) => {
    const [{ id, sender }] = group;
    const messages = group.map(buildMessage);
    if (sender.type === "visitors") {
      const node = cachedGroup(id, "", () =>
        make("div", "widget_messages_visitor-message")
      );
      setChildren(node, messages);
      return node;
    }
    const avatar = session.avatar(sender);
    const node = cachedGroup(id, avatar, () => {
      const image = make("div", "widget_messages_agent-message_icon");
      if (avatar) {
        image.style.backgroundImage = `url(${JSON.stringify(avatar)})`;
      }
      return make("div", "widget_messages_agent-message", [
        image,
        make("div", "widget_messages_agent-messages"),
      ]);
    });
    if (node.lastElementChild) {
      setChildren(node.lastElementChild, messages);
    }
    return node;
  };
  return {
    list,
    render: () =>
      setChildren(
        list,
        groupMessages(
          session.messages.filter(({ sender }) =>
            ["agents", "bots", "visitors"].includes(sender.type)
          )
        ).map(buildGroup)
      ),
  };
};

const createPanel = (builder: Builder, options: ViewOptions) => {
  const { labels, session, settings } = options;
  const { make } = builder;
  const color = readColor(settings.color);
  const logo = make("div", "widget_company-info_logo");
  if (settings.logo) {
    logo.style.backgroundImage = `url(${JSON.stringify(settings.logo)})`;
  }
  const heading = make("div", "widget_company-info", [
    logo,
    make("div", "widget_company-info_content", [
      make("div", "widget_company-info_name", [settings.name]),
      make("div", "widget_company-info_bio", [settings.bio]),
      session.offline
        ? make("div", "widget_company-info_offline", [labels.offline])
        : undefined,
    ]),
  ]);
  heading.style.backgroundColor = color;

  const messages = createMessages(builder, options);
  const typing = make("div", "widget_typing-label");
  const link = make("a", "widget_branding_link", [labels.branding]);
  link.href = "https://www.activecampaign.com/customer-messaging/conversations";
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  const footer = make("div", "widget_conversation_footer");
  const area = make("div", "widget_conversation", [messages.list, footer]);
  area.tabIndex = 0;
  const input = make("div", "");
  const node = make("div", "widget_container", [heading, area, input]);
  node.role = "dialog";
  node.ariaLabel = settings.name;
  node.style.setProperty("--accent", color);

  const tools = { builder, color, labels };
  let mode: string | undefined;
  const renderInput = () => {
    const { acceptsMessages, question } = session;
    const next = question ? `question:${question.id}` : String(acceptsMessages);
    if (mode === next) {
      return;
    }
    mode = next;
    input.replaceChildren();
    if (question) {
      input.append(
        createAnswer(tools, question, (answer) =>
          session.answer(question, answer)
        )
      );
    } else if (acceptsMessages) {
      input.append(
        createTextComposer(tools, {
          onInput: (text) => session.setWriting(text !== ""),
          onSend: (text) => session.send(text),
        })
      );
    }
    input.querySelector<HTMLElement>("textarea, input")?.focus();
  };

  let count = 0;
  area.addEventListener("scroll", () => {
    if (area.scrollTop === 0) {
      session.loadOlder();
    }
  });
  return {
    node,
    render() {
      const { typists } = session;
      const bottom = area.scrollHeight - area.scrollTop;
      const atEnd = bottom - area.clientHeight < 100;
      messages.render();
      typing.textContent = labels.typing(typists);
      setChildren(footer, [
        ...(typists.length > 0 ? [typing] : []),
        ...(settings.branding && typists.length === 0 ? [link] : []),
      ]);
      renderInput();
      if (session.messages.length !== count) {
        // Stay at the newest message, or keep the place when older ones arrive.
        area.scrollTop =
          atEnd || count === 0 ? area.scrollHeight : area.scrollHeight - bottom;
        count = session.messages.length;
        if (area.scrollHeight <= area.clientHeight) {
          session.loadOlder();
        }
      }
    },
  };
};

const createWelcome = (
  { icon, make }: Builder,
  { labels, session, settings }: ViewOptions,
  welcome: Welcome
) => {
  const { body, layout, radius, title } = welcome;
  const background = readColor(welcome.background || settings.color);
  const color = readColor(welcome.color, "#000000");
  const avatar = make("div", "widget_welcome_message_avatar");
  if (settings.logo) {
    avatar.style.backgroundImage = `url(${JSON.stringify(settings.logo)})`;
  }
  const content = make("button", "widget_welcome_message_content", [
    layout.endsWith("image") ? avatar : undefined,
    make("div", "widget_welcome_message_text", [
      title ? make("div", "widget_welcome_message_title", [title]) : undefined,
      body && layout.startsWith("title_body")
        ? make("div", "widget_welcome_message_body", [body])
        : undefined,
    ]),
  ]);
  content.style.borderRadius = `${radius}px`;
  content.addEventListener("click", () => session.open());
  const dismiss = make("button", "widget_welcome_message_dismiss", [
    icon(icons.cross),
  ]);
  dismiss.ariaLabel = labels.dismiss;
  dismiss.addEventListener("click", () => session.hideWelcome());
  for (const button of [content, dismiss]) {
    button.type = "button";
    button.style.backgroundColor = background;
    button.style.color = color;
  }
  const node = make("div", "widget_welcome_message", [
    make("div", "widget_welcome_message_inner", [dismiss, content]),
  ]);
  const { innerWidth } = window;
  node.style.width = `${innerWidth < 420 ? innerWidth - 20 : 400}px`;
  return node;
};

/** Draw the chat and keep it in step with the session. */
export const createChatView = (options: ViewOptions) => {
  const { labels, page, session, settings, shell, signal } = options;
  const builder = createBuilder(page);
  const { icon, make } = builder;
  const app = make(
    "div",
    `conversationChatPositionBottom${settings.side === "left" ? "Left" : "Right"}`
  );
  app.id = "conversations-app";
  app.style.height = "100%";
  const launcher = make("button", "widget_icon_container");
  launcher.type = "button";
  launcher.style.backgroundColor = readColor(settings.color);
  launcher.addEventListener("click", () =>
    session.isOpen ? session.close() : session.open()
  );
  const badge = make("div", "widget_notification-badge");
  const root = make(
    "div",
    `widget ${settings.side}${isLight(settings.color) ? " color-light" : ""}`,
    [launcher]
  );
  app.append(root);
  page.body.append(app);
  page.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && session.isOpen) {
        session.close();
        launcher.focus();
      }
    },
    { signal }
  );

  let panel: ReturnType<typeof createPanel> | undefined;
  let welcome: HTMLElement | undefined;
  let open: boolean | undefined;
  const renderOpen = () => {
    if (open === session.isOpen) {
      return;
    }
    open = session.isOpen;
    launcher.replaceChildren(icon(open ? icons.cross : icons.bubble));
    launcher.ariaExpanded = String(open);
    shell.setOpen(open);
    panel?.node.remove();
    panel = undefined;
    if (open) {
      panel = createPanel(builder, options);
      root.prepend(panel.node);
    }
  };
  const renderWelcome = () => {
    if (session.welcome && !open) {
      if (!welcome) {
        welcome = createWelcome(builder, options, session.welcome);
        root.prepend(welcome);
        const inner = welcome.firstElementChild?.getBoundingClientRect();
        shell.resize(welcome.getBoundingClientRect().width, inner?.height ?? 0);
      }
    } else if (welcome) {
      welcome.remove();
      welcome = undefined;
      shell.resize(0, 0);
    }
  };
  const renderBadge = () => {
    const { unread } = session;
    launcher.ariaLabel = open ? labels.close : labels.open;
    if (unread > 0 && !open) {
      const count = make("span", "widget_notification-badge_text", [
        unread > 9 ? "9+" : String(unread),
      ]);
      badge.replaceChildren(count);
      root.append(badge);
      launcher.ariaLabel += ` (${count.textContent})`;
    } else {
      badge.remove();
    }
  };
  return {
    render() {
      renderOpen();
      renderWelcome();
      renderBadge();
      panel?.render();
    },
  };
};
