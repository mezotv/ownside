import { isPresent, numberOf } from "@ownside/core/values";
import { createChat } from "@ownside/widget/chat";
import type { ChatMessage, MessageAction } from "@ownside/widget/chat";
import { createConversationList } from "@ownside/widget/conversation-list";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

import type { Handlers } from "./actions.js";
import { articleIn } from "./articles.js";
import { drawCall } from "./call-bar.js";
import type { Campaigns } from "./campaigns.js";
import { drawChannel } from "./channel-page.js";
import type { Channels } from "./channels.js";
import { createStaging } from "./composing.js";
import type { Channel, ZendeskConfig } from "./config.js";
import type { Core } from "./core.js";
import type { Customization } from "./customization.js";
import { isPhone } from "./device.js";
import { actionNames, drawAnswer, drawMessage, silence } from "./drawing.js";
import { applyLook, viewStyles } from "./look.js";
import { createMenu } from "./menu.js";
import type { MenuItem } from "./menu.js";
import { drawOffers } from "./offers.js";
import type { Places } from "./placement.js";
import type { Conversation, Message } from "./records.js";
import { drawForms, drawGreeting, drawSources } from "./sheets.js";
import type { Sound } from "./sound.js";
import {
  activeOf,
  findConversation,
  newestFirst,
  unreadTotal,
} from "./state.js";
import type { Streams } from "./streams.js";
import { summarize } from "./summary.js";
import { uploadLimit } from "./talk.js";
import { createTicketView } from "./ticket-view.js";
import type { TicketForm } from "./tickets.js";
import type { Voice } from "./voice.js";
import type { Waiting } from "./waiting.js";

export interface ViewParts {
  campaigns: Campaigns;
  channels: Channels;
  customization: Customization;
  handlers: Handlers;
  layer: () => number | undefined;
  places?: Places;
  sound: Sound;
  streams: Streams;
  voice: Voice;
  waiting: Waiting;
}
interface FormProgress {
  answers: Map<string, string>;
  error?: string;
  step: number;
}
const nearEdge = 60;
const mail = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$/u;

/** A place of its own in an element of the page. */
const hostIn = (parent: Element | undefined, id: string) =>
  parent && createHost({ id, parent, styles: viewStyles });
const captionOf = ({ launcher: { text, textOnPhones } }: ZendeskConfig) =>
  text && (!isPhone() || textOnPhones) ? text : "";
const directionOf = (locale: string) =>
  /^(?:ar|fa|he|ur)\b/u.test(locale) ? "rtl" : "ltr";

/** Draw the messenger. It reads the state and reports what the visitor does. */
export const createView = (core: Core, parts: ViewParts) => {
  const { config, labels, state } = core;
  const { campaigns, channels, customization, handlers, places } = parts;
  const { sound, streams, voice, waiting } = parts;
  const embedded = places !== undefined;
  const parent = places?.widget ?? places?.messageLog;
  const progress = new Map<string, FormProgress>();
  const names = new WeakMap<Message, { name: string } | null>();
  /** What each message looked like, so that only changes are drawn. */
  const drawn = new Map<string, string>();
  /** The article, panel or source list that covers the conversation. */
  let covered: (() => void) | undefined;
  let forms:
    | { chosen?: TicketForm | undefined; list: TicketForm[]; sent: boolean }
    | undefined;
  let shownForm: TicketForm | "list" | "sent" | undefined;
  let typing: string | null = null;
  let problem = "";
  const caption = captionOf(config);

  const layer = parts.layer();
  const chat = createChat({
    dir: directionOf(core.locale()),
    id: "ownside-zendesk",
    labels,
    lang: core.locale(),
    launcher: !embedded && config.launcher.outline !== "none",
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onAction: (drawing, action) => select(drawing, action),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onBack: () => goBack(),
    onClose: () => handlers.onClose(),
    onCreateConversation: () => handlers.onCreate(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onField: (drawing, value) => answer(drawing.id, value),
    ...(config.attachments && {
      onFiles: (files: readonly File[]) => {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        problem = staging.add(files) ? "" : labels.fileTooLarge;
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        drawNotice();
      },
    }),
    onInput: () => handlers.onTyping(),
    onLauncher: () => {
      if (chat.isOpen) {
        chat.close();
      } else {
        chat.open(!customization.keepsFocus);
      }
      return true;
    },
    onOpen: () => handlers.onOpen(),
    onSelectConversation: (id) => handlers.onSelect(id),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onSend: (text) => handlers.onSend(text, staging.take()),
    styles: viewStyles,
    subtitle: config.description,
    title: config.title,
    ...(caption && { launcherText: caption }),
    ...(parent && { parent }),
    ...(layer !== undefined && { zIndex: layer }),
  });
  const { host } = chat;
  if (embedded) {
    host.element.dataset.embedded = "";
  }
  const staging = createStaging(chat, labels, uploadLimit);
  const disclaimer = element(
    "p",
    { class: "typing", hidden: true },
    labels.aiDisclaimer
  );
  const call = element("div", { class: "call", hidden: true });
  chat.composer.element.before(call);
  chat.composer.element.after(disclaimer);
  const offers = element("div", { class: "offers", hidden: true });
  host.root.append(offers);
  const footer = chat.composer.element.parentElement;

  const listHost = hostIn(places?.conversationList, "ownside-zendesk-list");
  const listFrame = element("div", { class: "surface" });
  listHost?.root.append(listFrame);
  const outerList = listHost
    ? createConversationList(listFrame, labels, {
        onCreate: () => handlers.onCreate(),
        onSelect: (id) => handlers.onSelect(id),
      })
    : undefined;
  outerList?.setVisible(true);
  if (listHost) {
    listHost.element.dataset.embedded = "";
  }
  const sourceHost = hostIn(places?.sources, "ownside-zendesk-sources");

  const mayList = () => config.many && (config.mayList || core.app().mayList);
  const mayCreate = () => config.mayCreate && core.app().mayCreate;
  const ended = (conversation: Conversation | undefined) =>
    config.reopenDisabled && conversation?.status === "idle";

  const items = (): MenuItem[] => {
    const conversation = activeOf(state);
    const inLog = state.screen === "log" && conversation !== undefined;
    const talked = conversation?.messages.some(({ mine }) => mine) ?? false;
    const { position } = customization.part(
      "messageLog",
      "endConversationOption"
    );
    return [
      ...(inLog && config.transcript && talked
        ? [{ label: labels.transcript, onSelect: handlers.onTranscript }]
        : []),
      ...(inLog && config.endSession && talked && position !== "headerRight"
        ? [{ label: labels.endConversation, onSelect: handlers.onConclude }]
        : []),
      ...(config.sound
        ? [
            {
              label: sound.muted ? labels.soundOn : labels.soundOff,
              onSelect: () => sound.toggle(),
            },
          ]
        : []),
      ...(inLog ? channels.list : []).map((channel) => ({
        label: labels.channels[channel.type],
        onSelect: () => handlers.onChannel(channel),
      })),
      ...(inLog ? channels.linked : []).map(({ type }) => ({
        label: labels.unlink[type],
        onSelect: () => handlers.onUnlink(type),
      })),
    ];
  };
  const menu = createMenu(labels.menu, items);
  const endButton = element(
    "button",
    { class: "secondary", hidden: true, type: "button" },
    labels.endConversation
  );
  endButton.addEventListener("click", handlers.onConclude);
  chat.addHeaderTool(endButton);
  chat.addHeaderTool(menu.button);
  menu.button.closest("header")?.after(menu.list);

  const uncover = () => {
    const done = covered;
    covered = undefined;
    done?.();
  };
  /** Cover the conversation until the visitor goes back. */
  const cover = (content: Node, onClosed?: () => void) => {
    uncover();
    covered = () => onClosed?.();
    chat.setBack(true);
    chat.showSheet(content);
  };
  /** An account with several conversations shows the picture of the open one. */
  const headerPicture = () => {
    const { hideHeader } = customization.part("messageLog");
    const { hideAvatar } = customization.part("messageLog", "header");
    if (
      hideAvatar === true ||
      (hideHeader ?? customization.part("common").hideHeader) === true ||
      config.forms.enabled
    ) {
      return;
    }
    return config.many
      ? findConversation(state, state.activeId)?.iconUrl
      : config.avatar;
  };
  const draw = () => {
    drawOffers(offers, campaigns, handlers, {
      closeLabel: labels.close,
      covered: state.open || embedded,
    });
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    drawBadge();
    applyLook(chat, customization, config.radius);
    // A closed messenger loads no pictures and marks nothing as shown.
    if (!state.open) {
      return;
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    drawNotice();
    drawCall(call, voice, labels);
    menu.update();
    const picture = headerPicture();
    chat.setAvatars(picture ? [picture] : []);
    if (covered) {
      return;
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    drawScreen();
  };
  const goBack = () => {
    if (covered) {
      uncover();
      draw();
    } else if (state.screen === "forms" && forms?.chosen) {
      forms = { ...forms, chosen: undefined };
      draw();
    } else {
      handlers.onBack();
    }
  };

  const named = (message: Message) => {
    const { beforeDisplay } = core.hooks;
    if (!beforeDisplay || message.state) {
      return beforeDisplay ? (beforeDisplay(message) ?? undefined) : message;
    }
    let result = names.get(message);
    if (result === undefined) {
      const next = beforeDisplay(message);
      result = next ? { name: next.name } : null;
      names.set(message, result);
    }
    return result ? { ...message, name: result.name } : undefined;
  };
  const describe = (conversation: Conversation): ChatMessage[] => {
    const log = customization.part("messageLog");
    const { sources } = customization.part("messageLog", "citations");
    const { hidden } = customization.part("messageLog", "avatar");
    const messages = conversation.messages
      .map((message) => ({ message, shown: named(message) }))
      .filter(({ shown }) => shown !== undefined);
    const result: ChatMessage[] = [];
    let before = 0;
    for (const [index, { message, shown }] of messages.entries()) {
      if (!shown) {
        continue;
      }
      if (message.received - before > silence) {
        result.push({
          author: "system",
          content: {
            type: "text",
            value: new Date(message.received * 1000).toLocaleString(
              core.locale(),
              { dateStyle: "medium", timeStyle: "short" }
            ),
          },
          id: `time:${message.id}`,
          time: message.received * 1000 - 1,
        });
      }
      before = message.received;
      const step = progress.get(message.id);
      const question = shown.questions[step?.step ?? 0];
      result.push(
        drawMessage(shown, {
          answer: step?.answers.get(question?.name ?? ""),
          error: step?.error,
          hideAvatar: hidden === true,
          labels,
          last: index === messages.length - 1,
          question: step?.step,
          sources:
            sources === "bulletedList" || sources === "numberedList"
              ? sources
              : "button",
        })
      );
    }
    for (const live of streams.of(conversation.id)) {
      const { actionBlockEnabled } = customization.part(
        "messageLog",
        "streaming"
      );
      result.push(drawAnswer(live, labels, actionBlockEnabled !== false));
    }
    if (conversation.hasPrevious) {
      result.unshift({
        actions: [{ id: "earlier", label: labels.loadEarlier }],
        author: "system",
        id: "earlier",
        time: 0,
      });
    }
    if (config.privacyNotice !== undefined) {
      result.push({
        author: "system",
        content: { type: "text", value: labels.privacy },
        id: "privacy",
        ...(log.privacyNotice !== "bottom" && { time: 1 }),
        ...(config.privacyNotice && {
          actions: [
            {
              id: "privacy",
              label: labels.privacyLink,
              url: config.privacyNotice,
            },
          ],
        }),
      });
    }
    return result;
  };
  const drawLog = () => {
    const conversation = activeOf(state);
    const wanted = conversation ? describe(conversation) : [];
    if (state.failed && !conversation) {
      wanted.push({
        actions: [{ id: "reload", label: labels.retry }],
        author: "system",
        content: { type: "text", value: labels.failed },
        id: "failed",
      });
    }
    const ids = new Set(wanted.map(({ id }) => id));
    for (const id of drawn.keys()) {
      if (!ids.has(id)) {
        drawn.delete(id);
        chat.messages.remove(id);
      }
    }
    for (const message of wanted) {
      const text = JSON.stringify(message);
      if (drawn.get(message.id) !== text) {
        drawn.set(message.id, text);
        chat.messages.upsert(message);
      }
    }
    chat.messages.setTyping(typing);
    if (chat.view !== "messages") {
      chat.showMessages();
      chat.messages.scrollToEnd();
    }
    const last = conversation?.messages.findLast(({ mine }) => !mine);
    chat.composer.setVisible(
      !(last?.blocksComposer && !last.submitted) && !ended(conversation)
    );
    const footnote =
      customization.part("messageLog").aiDisclaimerPosition !== "author";
    disclaimer.hidden = !(
      config.aiDisclaimer &&
      footnote &&
      conversation?.messages.some(({ automated }) => automated)
    );
  };

  const summaries = () =>
    newestFirst(state.conversations).map((conversation) =>
      summarize(core, customization, conversation)
    );
  const drawList = () => {
    chat.setConversations(summaries());
    chat.setCreatable(mayCreate());
    if (chat.view !== "conversations") {
      chat.showConversations();
    }
  };

  const showTicket = (form: TicketForm) => {
    const givenName = core.store.readVisitor("givenName");
    const email = core.store.readVisitor("email");
    chat.showSheet(
      element("h3", {}, form.name),
      createTicketView({
        attachments: config.attachments,
        form,
        known: {
          ...(email && { email }),
          ...(givenName && { name: givenName }),
        },
        labels,
        name: {
          required: config.forms.nameRequired,
          shown: config.forms.nameShown,
        },
        onSubmit: async (answers) => {
          await handlers.onTicket(form, answers);
          forms = { list: forms?.list ?? [], sent: true };
          draw();
        },
        onUpload: handlers.onUpload,
      })
    );
  };
  const drawTickets = () => {
    if (!forms) {
      return;
    }
    const next = forms.sent
      ? "sent"
      : (forms.chosen ?? (forms.list.length === 1 ? forms.list[0] : "list"));
    if (next === shownForm && chat.view === "sheet") {
      return;
    }
    shownForm = next;
    if (next === "sent") {
      chat.showSheet(element("p", { role: "status" }, labels.formSent));
    } else if (next === "list" || !next) {
      chat.showSheet(
        drawForms(forms.list, labels.formChoice, (form) => {
          if (forms) {
            forms = { ...forms, chosen: form };
          }
          draw();
        })
      );
    } else {
      showTicket(next);
      handlers.onForm(next);
    }
  };
  let greeting: string | undefined;
  const drawPre = () => {
    const pre = customization.preConversation;
    if (!pre) {
      return;
    }
    const key = JSON.stringify(pre);
    if (greeting !== key || chat.view !== "sheet") {
      greeting = key;
      chat.showSheet(drawGreeting(pre, (text) => handlers.onSend(text, [])));
    }
    chat.composer.setVisible(!pre.hideComposer);
  };
  /** Whether an earlier screen exists. */
  const leadsBack = () => {
    const talked = state.conversations.length > 0;
    if (state.screen === "log") {
      return mayList() && !outerList && talked;
    }
    if (state.screen === "forms") {
      return Boolean(forms?.chosen) && !forms?.sent;
    }
    return state.screen === "pre" && talked;
  };
  const offersEnd = () => {
    const { position } = customization.part(
      "messageLog",
      "endConversationOption"
    );
    return (
      state.screen === "log" &&
      config.endSession &&
      position === "headerRight" &&
      (activeOf(state)?.messages.some(({ mine }) => mine) ?? false)
    );
  };
  const drawScreen = () => {
    const { screen } = state;
    // The form has its own fields, and a hidden composer is one too many.
    if (screen === "forms") {
      chat.composer.element.remove();
    } else if (!chat.composer.element.isConnected) {
      footer?.prepend(chat.composer.element);
    }
    disclaimer.hidden = true;
    chat.setBack(leadsBack());
    outerList?.set(summaries());
    outerList?.setCreatable(mayCreate());
    if (screen !== "list") {
      chat.setConversations([]);
    }
    if (screen === "list") {
      drawList();
    } else if (screen === "log") {
      drawLog();
    } else if (screen === "forms") {
      drawTickets();
    } else {
      drawPre();
    }
    endButton.hidden = !offersEnd();
  };

  const drawBadge = () => {
    chat.setUnread(unreadTotal(state, config.many));
    chat.setLauncherText(chat.isOpen ? "" : caption);
  };
  const drawNotice = () => {
    const pending = new Set(
      core
        .app()
        .channels.map(({ type }) => channels.notice(type))
        .filter(isPresent)
    );
    const waitingLink = pending.has("pending") ? labels.linkPending : "";
    const linking = pending.has("failed") ? labels.channelFailed : waitingLink;
    const id = state.screen === "log" ? state.activeId : undefined;
    chat.setNotice(
      problem || linking || (id === undefined ? "" : waiting.notice(id))
    );
  };
  /** Keep the answer to one question, and send the form after the last one. */
  const answer = (id: string, value: string) => {
    const form = activeOf(state)?.messages.find((item) => item.id === id);
    const current = progress.get(id) ?? { answers: new Map(), step: 0 };
    const question = form?.questions[current.step];
    if (!form || !question) {
      return;
    }
    const wrong =
      question.type === "email"
        ? !mail.test(value)
        : value.length < (question.shortest ?? 1) ||
          value.length > (question.longest ?? Infinity);
    const answers = new Map(current.answers).set(question.name, value);
    if (wrong) {
      const error =
        question.type === "email" ? labels.emailInvalid : labels.fieldRequired;
      progress.set(id, { answers, error, step: current.step });
    } else if (current.step === form.questions.length - 1) {
      progress.set(id, { answers, step: current.step });
      handlers.onAnswer(form, answers);
    } else {
      progress.set(id, { answers, step: current.step + 1 });
    }
    draw();
  };
  const select = (drawing: ChatMessage, action: MessageAction) => {
    const conversation = activeOf(state);
    if (action.id === "earlier" && conversation) {
      handlers.onEarlier(conversation);
      return;
    }
    if (action.id === "reload") {
      state.failed = false;
      handlers.onOpen();
      return;
    }
    const message = conversation?.messages.find(({ id }) => id === drawing.id);
    if (!message) {
      return;
    }
    if (action.id.startsWith(actionNames.submit)) {
      answer(message.id, action.id.slice(actionNames.submit.length));
    } else if (action.id === actionNames.retry) {
      handlers.onRetry(message);
    } else if (action.id === actionNames.sources) {
      handlers.onSources(message);
    } else {
      const chosen = [
        ...message.actions,
        ...message.items.flatMap((item) => item.actions),
      ].find(({ id }) => id === action.id);
      if (chosen) {
        handlers.onAction(message, chosen);
      }
    }
  };
  /** Links to articles open here. The page may take over the others. */
  host.root.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element ? event.target.closest("a") : null;
    if (!link || link.target !== "_blank") {
      return;
    }
    if (link.href === config.privacyNotice) {
      handlers.onPrivacy();
    }
    const article = articleIn(link.href, config.host);
    const viewer = config.features.articleViewer === true;
    if (article && viewer && link.textContent !== labels.openArticle) {
      event.preventDefault();
      handlers.onArticle(article.id, article.locale);
    } else if (core.options.onLink?.(link.href)) {
      event.preventDefault();
    }
  });
  const body = chat.messages.element.parentElement;
  body?.addEventListener(
    "scroll",
    () => {
      const conversation = activeOf(state);
      if (state.screen === "log" && conversation?.hasPrevious) {
        if (body.scrollTop < nearEdge) {
          handlers.onEarlier(conversation);
        }
      } else if (
        state.screen === "list" &&
        state.hasMore &&
        body.scrollHeight - body.scrollTop - body.clientHeight < nearEdge
      ) {
        handlers.onMoreConversations();
      }
    },
    { passive: true }
  );

  /** What the page had before a phone showed the messenger over it. */
  let pageOverflow: string | undefined;
  const lockPage = (locked: boolean) => {
    const { style } = document.documentElement;
    if (locked && isPhone() && !embedded && pageOverflow === undefined) {
      pageOverflow = style.overflow;
      style.overflow = "hidden";
    } else if (!locked && pageOverflow !== undefined) {
      style.overflow = pageOverflow;
      pageOverflow = undefined;
    }
  };
  return {
    close() {
      lockPage(false);
      chat.close();
    },
    cover,
    dispose() {
      lockPage(false);
      uncover();
      chat.dispose();
      listHost?.dispose();
      sourceHost?.dispose();
    },
    draw,
    embedded,
    host,
    lockPage,
    open: () => chat.open(false),
    setForms(list: TicketForm[]) {
      forms = { list, sent: false };
      shownForm = undefined;
      draw();
    },
    setLayer(value: number) {
      host.setLayer(numberOf(value) ?? 0);
    },
    setProblem(text: string) {
      problem = text;
      drawNotice();
    },
    setTyping(name: string | null) {
      typing = name;
      chat.messages.setTyping(name);
    },
    setVisible: chat.setVisible,
    showChannel(channel: Channel) {
      cover(
        drawChannel(channel, {
          labels,
          load: () => channels.address(channel),
          onFollow: () => channels.attempted(channel.type),
        })
      );
    },
    /** Show the sources of a message, in the page when it has a place for them. */
    showSources(message: Message, onClosed: () => void) {
      if (places?.sourcesByPage) {
        return;
      }
      const content = drawSources(message.references, labels.sources);
      if (sourceHost) {
        sourceHost.root.replaceChildren(
          element("div", { class: "surface sheet" }, content)
        );
      } else {
        cover(content, onClosed);
      }
    },
    uncover() {
      if (covered) {
        uncover();
        draw();
      }
    },
  };
};
export type View = ReturnType<typeof createView>;
