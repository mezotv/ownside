import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { ChatMessage, MessageAction } from "@ownside/widget/chat";

import { createAnswers } from "./answers.js";
import { findEmail } from "./checks.js";
import { createComposing } from "./composing.js";
import { isShown, summaryOf, toChatMessage } from "./content.js";
import type { Events } from "./events.js";
import { addExtras } from "./extras.js";
import { createFaces, personOf } from "./images.js";
import type { CrispLabels } from "./labels.js";
import { createHelpdesk, createLookups } from "./lookups.js";
import { createMessages } from "./messages.js";
import type { Message } from "./messages.js";
import { createPrompts } from "./prompts.js";
import type { Website } from "./settings.js";
import { createHelpdeskSheet, openFrame, openGame } from "./sheets.js";
import type { Sound } from "./sound.js";
import type { State } from "./state.js";
import type { Sync } from "./sync.js";
import { createPendingFiles } from "./tools.js";
import { createUploads } from "./uploads.js";
import { createView } from "./view.js";
import { isBlocked, isInvisible, isMobileView } from "./visibility.js";
import type { Visitor } from "./visitor.js";
import { sessionOf } from "./wire.js";
import type { Wire } from "./wire.js";

export interface ChatServices {
  /** Whether an operator can answer now. */
  available: () => boolean;
  events: Events;
  labels: CrispLabels;
  locale: () => string;
  onStart: () => void;
  /** The first message of a visitor who can be reached by email. */
  onReachable: () => void;
  play: (sound: Sound) => void;
  /** Validate and store a contact detail. Returns false when it is invalid. */
  setContact: (kind: "email" | "phone", value: string) => boolean;
  state: State;
  sync: Sync;
  visitor: Visitor;
  website: Website;
}
const identityDelay = 5000;
export type StartMode = "large" | "open" | "small";

interface LateActions {
  action?: (message: ChatMessage, action: MessageAction) => void;
  back?: () => void;
  draw?: (message: Message) => void;
  field?: (message: ChatMessage, value: string) => void;
  files?: (files: readonly File[]) => void;
  game?: () => void;
  input?: (text: string) => void;
  received?: (message: Message, isNew: boolean) => void;
  send?: (text: string) => void;
  sent?: (message: Message) => void;
  start?: (mode: StartMode, focus?: boolean) => Promise<void>;
  toggle?: (open: boolean) => void;
  unread?: () => void;
}

const isReal = (message: Message) =>
  fieldsOf(message.raw.user).source !== "local";

const mainConversation = "default";

/** Everything the visitor sees, tied to the state that Crisp stores. */
export const createChatController = (wire: Wire, services: ChatServices) => {
  const { events, labels, state, visitor, website } = services;
  const { options, scope } = wire;
  const { flag, text: settings } = website;
  const main = wire.session.id;
  const faces = createFaces(
    options.websiteId,
    website.buster,
    settings.operator_avatar
  );
  const sessions = [main];
  const locked = new Map<string, Set<string>>();
  let initialized = false;
  let starting: Promise<void> | undefined;
  let hidden = false;
  let forced = false;
  let applying = false;
  let answersOpen = false;
  let moveFocus = false;
  let stopTyping: (() => void) | undefined;
  let cancelDraft: (() => void) | undefined;
  let cancelTyping: (() => void) | undefined;

  const current = () => {
    const conversation = textOf(state.get("conversation"));
    return conversation === mainConversation ? main : conversation;
  };
  const isOpen = () => initialized && state.get("maximized") === true;
  const siteUrl = () => {
    const domain = textOf(website.channels.helpdesk);
    return domain && `https://${domain}/`;
  };

  // The view reports visitor actions before the functions below exist.
  const late: LateActions = {};
  const view = createView(scope, website, labels, services.locale(), {
    onAction: (message, action) => late.action?.(message, action),
    onBack: () => late.back?.(),
    onClose: () => late.toggle?.(false),
    onCreateConversation: () =>
      wire.socket.emit("session:child:create", {
        autojoin: { expire: 300_000 },
      }),
    onField: (message, value) => late.field?.(message, value),
    onFiles: (files) => late.files?.(files),
    onInput: (value) => late.input?.(value),
    onLauncher() {
      if (initialized) {
        return false;
      }
      late.start?.("open", true);
      return true;
    },
    onOpen: () => late.toggle?.(true),
    onSelectConversation: (id) =>
      state.set("conversation", id === main ? mainConversation : id),
    onSend: (text) => late.send?.(text),
  });
  const { chat } = view;
  scope.add(() => view.dispose());

  const messages = createMessages(wire, services.sync, {
    onChange: (message) => late.draw?.(message),
    onReceived: (message, isNew) => late.received?.(message, isNew),
    onRemoved(session, fingerprint) {
      if (session === current()) {
        chat.messages.remove(String(fingerprint));
      }
    },
    onSent: (message) => late.sent?.(message),
    onUnread: () => late.unread?.(),
  });
  const compose = createComposing(wire, {
    excerpts: () =>
      flag.visitor_compose &&
      (flag.ignore_privacy || navigator.doNotTrack !== "1"),
    onSent: (data) => events.emit("message:compose:sent", data),
  });
  const upload = createUploads(wire);
  const lookup = createLookups(wire);
  const library = createHelpdesk(wire, lookup);
  /** Every search of the help center is also an event for the page. */
  const helpdesk = {
    ...library,
    async search(locale: string, query: string) {
      const articles = await library.search(locale, query);
      const base = siteUrl();
      if (base) {
        events.emit("helpdesk:queried", {
          query,
          results: articles.map((article) => ({
            title: article.title,
            url: `${base}${article.locale}/article/${article.slug}/`,
          })),
        });
      }
      return articles;
    },
  };

  const everyMessage = () =>
    sessions.flatMap((session) => messages.list(session));
  const lastMessage = () =>
    Math.max(0, ...everyMessage().map(({ timestamp }) => timestamp));
  const invisible = () =>
    !forced &&
    isInvisible(options, website, {
      available: services.available(),
      lastMessage: lastMessage(),
      locale: services.locale(),
    });
  const isVisible = () => !hidden && !invisible();
  const refreshUnread = () =>
    view.setUnread(messages.unread, messages.unread > 0 && isVisible());

  const inView = () => {
    const session = current();
    return isOpen() &&
      isVisible() &&
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      chat.view === "messages"
      ? session
      : undefined;
  };
  const refreshInView = () => messages.setInView(inView());
  const markSeen = (session: string) => {
    if (initialized) {
      state.alert("new_messages", "hide", session);
    }
  };

  const awayNotice = () => (services.available() ? "" : labels.away);
  const lock = (session: string, reason: string, active: boolean) => {
    const reasons = locked.get(session) ?? new Set();
    locked.set(session, reasons);
    if (active) {
      reasons.add(reason);
    } else {
      reasons.delete(reason);
    }
    if (session === current()) {
      chat.composer.setEnabled(reasons.size === 0);
      chat.setNotice(reasons.has("resolved") ? labels.locked : awayNotice());
    }
  };

  const prompts = createPrompts(wire, state, {
    asks: { email: flag.email_visitors, phone: flag.phone_visitors },
    current,
    draw: (message) => view.draw(message),
    labels,
    onEmail: (email) => services.setContact("email", email),
    onGame: () => late.game?.(),
    onPhone: (phone) => services.setContact("phone", phone),
    onReply: (text) => late.send?.(text),
    onStart: () => lock(current() ?? main, "start", false),
    remove: (id) => chat.messages.remove(id),
  });

  const refreshList = () =>
    chat.setConversations(
      sessions.map((id) => {
        const last = messages.list(id).at(-1);
        const agent = messages.list(id).findLast(({ mine }) => !mine);
        return {
          avatar: faces.face(120, faces.website),
          id,
          preview: summaryOf(last),
          title:
            textOf(fieldsOf(agent?.raw.user).nickname) ?? labels.conversations,
          unread: messages.list(id).some(({ mine, read }) => !mine && !read),
          ...(last && { time: last.timestamp }),
        };
      })
    );
  const headFaces = () => [
    ...website.header.map((operator) => personOf(operator)),
    faces.website,
  ];
  const refreshHeading = () => {
    const user = fieldsOf(state.get("operator", current()));
    const name = textOf(user.nickname) ?? website.name;
    if (initialized) {
      const talking = settings.header_avatars !== "website" && user.user_id;
      chat.setAvatars(
        talking
          ? [faces.face(240, personOf(user))]
          : headFaces().map((face) => faces.face(120, face))
      );
    }
    const count =
      flag.show_count && website.operatorCount > 1
        ? ` (${website.operatorCount})`
        : "";
    chat.setHeading(name, (services.available() ? labels.online : "") + count);
  };
  const draw = (message: Message) => {
    if (initialized && message.session === current() && isShown(message)) {
      view.draw(toChatMessage(message, labels, faces));
    }
  };
  const drawWelcome = (session: string) => {
    if (!messages.count(session)) {
      view.draw({
        author: "agent",
        content: { type: "text", value: labels.welcome },
        id: "welcome",
        name: website.name,
        ...(settings.operator_avatar !== "hide" && {
          avatar: faces.face(120, faces.website),
        }),
        time: 0,
      });
    }
  };
  /** Draw the selected conversation, or the list when none is selected. */
  const show = () => {
    if (!initialized) {
      return;
    }
    const session = current();
    chat.setBack(sessions.length > 1 || isMobileView(options) || flag.home);
    chat.messages.clear();
    if (session) {
      chat.showMessages();
      drawWelcome(session);
      for (const message of messages.list(session)) {
        draw(message);
      }
      chat.composer.setValue(textOf(state.get("textarea", session)) ?? "");
      chat.composer.setEnabled(!locked.get(session)?.size);
      prompts.refresh();
      refreshHeading();
      chat.messages.scrollToEnd();
      if (isOpen()) {
        markSeen(session);
      }
    } else {
      refreshList();
      chat.showConversations();
      chat.setHeading(website.name);
    }
    refreshInView();
  };
  const showList = () => {
    answersOpen = false;
    if (chat.view === "sheet") {
      show();
    } else {
      state.set("conversation", null);
    }
  };
  const sheetHost = {
    back: show,
    labels,
    locale: services.locale,
    show(...content: Node[]) {
      chat.showSheet(...content);
      chat.setBack(true);
      refreshInView();
    },
  };
  const helpSheet = createHelpdeskSheet(
    sheetHost,
    helpdesk,
    siteUrl,
    () => settings.helpdesk_navigate === "deep"
  );
  const answers = createAnswers(wire, sheetHost, () => {
    answersOpen = true;
  });

  const apply = () => {
    const open = isOpen();
    if (open === chat.isOpen || !isVisible()) {
      refreshInView();
      return;
    }
    applying = true;
    if (open) {
      chat.open(moveFocus);
      const session = current();
      if (session) {
        markSeen(session);
      }
    } else {
      chat.close();
    }
    applying = false;
    refreshInView();
  };
  const onToggle = (open: boolean) => {
    view.setTip(false);
    if (applying || !isVisible()) {
      return;
    }
    state.set("maximized", open);
    if (!open && options.lockMaximized) {
      state.set("maximized", true);
    }
  };
  state.on("maximized", (_session, value) => {
    if (initialized) {
      events.emit(value === true ? "chat:opened" : "chat:closed");
      apply();
    }
  });
  state.on("conversation", show);
  state.on("expanded", (_session, value) => view.setExpanded(value === true));
  state.on("intent", () => prompts.refresh());
  state.on("operator", refreshHeading);
  state.on("textarea", (session, value) => {
    if (session === current() && !chat.isOpen) {
      chat.composer.setValue(textOf(value) ?? "");
    }
  });

  const openHelpdesk = () => {
    if (siteUrl()) {
      helpSheet.open();
    }
  };

  const composeNotice = (session: string) =>
    events.emit("message:compose:received", { session_id: session });
  const run = async (mode: StartMode) => {
    const { promise, resolve } = Promise.withResolvers<null>();
    scope.timeout(() => resolve(null), 0);
    await promise;
    initialized = true;
    services.onStart();
    if (mode === "open") {
      events.emit("chat:initiated");
      if (state.get("maximized") === true) {
        events.emit("chat:opened");
      } else {
        state.set("maximized", true);
      }
    } else {
      state.set("maximized", mode === "large", main, { force: true });
    }
    show();
    apply();
    for (const session of sessions) {
      composeNotice(session);
    }
    const initial = settings.mode_initial;
    if (flag.helpdesk_only || initial === "helpdesk") {
      openHelpdesk();
    } else if (flag.home || initial === "home") {
      state.set("conversation", null);
    }
  };
  const start = async (mode: StartMode, focus = false) => {
    moveFocus = focus;
    if (initialized) {
      if (mode !== "small") {
        state.set("maximized", true);
      }
    } else {
      starting ??= run(mode);
      await starting;
    }
    moveFocus = false;
  };

  const waited = new Map<string, () => void>();
  const askIdentity = (session: string) => {
    const now = Date.now();
    const automated = messages
      .list(session)
      .some(
        ({ mine, raw, timestamp }) =>
          !mine && raw.automated === true && now - timestamp <= identityDelay
      );
    // With two ways to be reached, the visitor chooses one first.
    const choice = automated || (flag.email_visitors && flag.phone_visitors);
    const single = flag.email_visitors ? "email" : "phone";
    state.intent("identity", choice ? "default" : single, session);
    state.alert("warn_reply", "show", session);
  };
  const checkIdentity = (session: string) => {
    const { identity } = fieldsOf(state.get("intent", session));
    const force = flag.force_identify;
    if (identity !== undefined && !(force && identity === "default")) {
      return;
    }
    const known = visitor.get("email") || visitor.get("phone");
    if (known || !(flag.email_visitors || flag.phone_visitors)) {
      state.alert("wait_reply", "show", session);
      return;
    }
    waited.get(session)?.();
    waited.set(
      session,
      scope.timeout(() => askIdentity(session), force ? 0 : identityDelay)
    );
    if (force) {
      lock(session, "identify", true);
    }
  };
  const onSent = (message: Message) => {
    draw(message);
    refreshList();
    events.emit("message:sent", message.raw);
    if (everyMessage().length === 1 && visitor.get("email")) {
      services.onReachable();
    }
  };
  const afterSend = (session: string, text: string) => {
    prompts.set(session, "quick");
    const suggested = visitor.get("email") ? undefined : findEmail(text);
    if (suggested && flag.email_visitors) {
      prompts.set(session, "suggest", {
        actions: [
          { id: suggested, label: suggested },
          { id: "skip", label: labels.skip },
        ],
        content: { type: "text", value: labels.useEmail },
      });
      return;
    }
    checkIdentity(session);
    if (flag.wait_game) {
      scope.timeout(
        () => {
          if (fieldsOf(state.get("alert", session)).wait_reply !== "lock") {
            state.intent("game", true, session);
          }
        },
        30_000 + Math.random() * 30_000
      );
    }
  };
  const send = (
    type: string,
    content: Value,
    attachments: Fields[] = [],
    session = current() ?? main
  ) => {
    cancelTyping?.();
    cancelDraft?.();
    compose(session, "stop");
    chat.messages.remove("welcome");
    messages.send(session, type, content, attachments);
    state.set("textarea", "", session);
    services.play("sent");
    afterSend(session, textOf(content) ?? "");
  };
  const pending = createPendingFiles(chat, labels, () => {
    for (const file of pending.take()) {
      send("file", file);
    }
  });
  const sendText = (text: string) => send("text", text, pending.take());
  const onFiles = async (files: readonly File[]) => {
    const session = current() ?? main;
    const results = await Promise.allSettled(
      files.map((file) => upload(session, file))
    );
    for (const result of results) {
      if (result.status === "fulfilled") {
        pending.add(result.value);
      } else {
        const { reason } = result;
        const large = reason instanceof Error && reason.message === "too-large";
        chat.setNotice(large ? labels.tooLarge : labels.uploadFailed);
        scope.timeout(() => chat.setNotice(awayNotice()), 5000);
      }
    }
  };
  const onInput = (text: string) => {
    const session = current();
    if (!session) {
      return;
    }
    cancelTyping?.();
    cancelTyping = scope.timeout(
      () => compose(session, text ? "start" : "stop", text),
      200
    );
    cancelDraft?.();
    cancelDraft = scope.timeout(
      () => state.set("textarea", text, session),
      1000
    );
  };

  const find = ({ id }: ChatMessage) => {
    const session = current();
    return session ? messages.lookup(session, Number(id)) : undefined;
  };
  const onAction = (shown: ChatMessage, action: MessageAction) => {
    if (prompts.action(shown.id, action.id)) {
      return;
    }
    const message = find(shown);
    if (!message || message.mine || message.type !== "picker") {
      return;
    }
    const content = fieldsOf(message.content);
    const choices = listOf(content.choices).map(fieldsOf);
    const chosen = choices.find(({ value }) => String(value) === action.id);
    if (!chosen) {
      return;
    }
    const target = fieldsOf(chosen.action);
    const url = textOf(target.target);
    if (target.type === "frame" && url) {
      openFrame(sheetHost, url, textOf(content.text) ?? "");
    }
    if (chosen.selected !== true) {
      const answered = choices.map((choice) => ({
        ...choice,
        selected: choice === chosen,
      }));
      lock(message.session, `prompt/${message.fingerprint}`, false);
      messages.answer(message, { ...content, choices: answered });
    }
  };
  const onField = (shown: ChatMessage, value: string) => {
    if (prompts.field(shown.id, value)) {
      return;
    }
    const message = find(shown);
    if (message && !message.mine && value) {
      lock(message.session, `prompt/${message.fingerprint}`, false);
      messages.answer(message, { ...fieldsOf(message.content), value });
    }
  };

  const setTyping = (session: string, active: boolean) => {
    stopTyping?.();
    stopTyping = undefined;
    if (session !== current()) {
      return;
    }
    const { nickname } = fieldsOf(state.get("operator", session));
    chat.messages.setTyping(active ? (textOf(nickname) ?? "") : null);
    if (active) {
      stopTyping = scope.timeout(() => setTyping(session, false), 120_000);
    }
  };
  const runIntent = (message: Message) => {
    const { session } = message;
    switch (fieldsOf(message.raw.properties)["x-client-intent"]) {
      case "ask-email": {
        return state.intent("identity", "email", session);
      }
      case "ask-phone": {
        return state.intent("identity", "phone", session);
      }
      case "state-start": {
        prompts.set(session, "start", {
          actions: [{ id: "start", label: labels.start }],
        });
        return lock(session, "start", true);
      }
      case "state-escalate": {
        if (!visitor.get("email") && flag.email_visitors) {
          scope.timeout(
            () => state.intent("identity", "email", session, true),
            1000
          );
        }
        break;
      }
      default:
    }
  };
  const lockPrompt = (message: Message) => {
    const content = fieldsOf(message.content);
    const answered =
      Boolean(content.value) ||
      listOf(content.choices).some((item) => fieldsOf(item).selected === true);
    const asks = message.type === "field" || message.type === "picker";
    if (asks && content.required === true) {
      const fresh = Date.now() - message.timestamp < 86_400_000;
      lock(
        message.session,
        `prompt/${message.fingerprint}`,
        !answered && fresh
      );
    }
  };
  const noteReply = (message: Message) => {
    if (!message.mine && isReal(message) && message.type !== "event") {
      state.alert("wait_reply", "lock", message.session);
      state.intent("game", false, message.session, true);
    }
  };
  const onReceived = async (message: Message, isNew: boolean) => {
    const { session } = message;
    if (isNew) {
      await start("small");
      const user = fieldsOf(message.raw.user);
      if (textOf(user.user_id)) {
        state.set("operator", user, session);
      }
      setTyping(session, false);
      noteReply(message);
      runIntent(message);
      if (session === current()) {
        chat.messages.remove("welcome");
        markSeen(session);
      }
      if (isReal(message) && message.raw.stealth !== true) {
        services.play("message");
      }
    }
    lockPrompt(message);
    draw(message);
    refreshList();
    events.emit("message:received", message.raw);
  };

  Object.assign(late, {
    action: onAction,
    back: showList,
    draw,
    field: onField,
    files: onFiles,
    game: () => openGame(sheetHost),
    input: onInput,
    received: onReceived,
    send: sendText,
    sent: onSent,
    start,
    toggle: onToggle,
    unread: refreshUnread,
  } satisfies LateActions);

  const refreshVisibility = () => {
    const visible = isVisible();
    if (visible !== chat.isVisible) {
      applying = true;
      chat.setVisible(visible);
      applying = false;
    }
    chat.setLauncherVisible(!options.lockMaximized);
    lock(
      main,
      "blocked",
      options.lockMaximized === true &&
        (flag.hide_vacation || isBlocked(website, services.locale()))
    );
    apply();
    refreshUnread();
  };
  const addSession = (id: string) => {
    if (!sessions.includes(id)) {
      sessions.push(id);
    }
  };

  const { on } = wire.socket;
  on("message:compose:received", (data) => {
    if (!flag.operator_privacy || data.automated === true) {
      setTyping(sessionOf(wire, data), data.type === "start");
    }
    events.emit("message:compose:received", data);
  });
  on("session:child:created", (data) => {
    const id =
      textOf(data.session_id) ?? textOf(fieldsOf(data.redirect).session_id);
    if (id && !data.error) {
      addSession(id);
      composeNotice(id);
      state.set("conversation", id);
    }
  });
  const resolve = (session: string, data: Fields) =>
    lock(
      session,
      "resolved",
      settings.conversations_lock !== "disabled" && data.is_locked === true
    );
  on("session:resolution", (data) => resolve(sessionOf(wire, data), data));
  on("session:error", (data) => {
    if (data.type === "email:invalid_format") {
      state.alert("email_invalid", "show", sessionOf(wire, data));
    }
  });

  addExtras({
    chat,
    current: () => current() ?? main,
    helpSheet,
    labels,
    lookup,
    onFiles,
    openAnswers: answers.open,
    openHelpdesk,
    prompts,
    send: (type, content) => {
      if (chat.view === "sheet") {
        show();
      }
      send(type, content);
    },
    sheetHost,
    siteUrl,
    upload,
    website,
    wire,
  });
  for (const name of ["focus", "blur", "resize"] as const) {
    scope.listen(window, name, refreshInView);
  }

  /** Messages from the page itself, shown in the name of the team. */
  const localUser = (asWebsite: boolean): Fields => {
    const [operator] = asWebsite ? [] : website.operators;
    return operator
      ? {
          nickname: operator.nickname,
          source: "local",
          user_id: operator.user_id,
          ...(operator.avatar && { avatar: operator.avatar }),
        }
      : {
          nickname: website.name,
          source: "local",
          type: "website",
          user_id: options.websiteId,
        };
  };

  return {
    addSession,
    get answersOpen() {
      return isOpen() && answersOpen && chat.view === "sheet";
    },
    chat,
    close() {
      if (initialized) {
        state.set("maximized", false);
      }
    },
    /** Settle identity questions once a contact detail is known. */
    contactKnown() {
      if (!initialized) {
        return;
      }
      for (const session of sessions) {
        prompts.set(session, "suggest");
        if (messages.list(session).some(({ mine }) => mine)) {
          state.alert("wait_reply", "show", session);
        }
        state.alert("warn_reply", "hide", session);
        state.alert("email_invalid", "hide", session);
        state.intent("identity", false, session);
        lock(session, "identify", false);
      }
    },
    current,
    faces,
    hasMessages: () => everyMessage().length > 0,
    helpdesk,
    get initialized() {
      return initialized;
    },
    invisible,
    isOngoing: () => everyMessage().some(isReal),
    isOpen,
    isVisible,
    markAllRead() {
      for (const session of sessions) {
        messages.markRead(session);
      }
    },
    messages,
    noteHistory(session: string) {
      for (const message of messages.list(session)) {
        noteReply(message);
        lockPrompt(message);
      }
    },
    openAnswers: answers.open,
    openHelpdesk,
    /** Load the pictures of the invitation while the chat is still closed. */
    prepareTip() {
      if (!initialized && isVisible()) {
        view.setTipFaces(headFaces().map((face) => faces.face(60, face)));
      }
    },
    prompts,
    /** Search the help center for the page and report the results as an event. */
    async query(text: string) {
      await helpdesk.search(services.locale(), text);
    },
    refresh() {
      view.refresh();
      refreshVisibility();
      refreshHeading();
      chat.setNotice(awayNotice());
    },
    resolve,
    send,
    sessionId: main,
    setHidden(next: boolean) {
      hidden = next;
      forced = !next;
      refreshVisibility();
    },
    setText(text: string) {
      if (initialized) {
        chat.composer.setValue(text);
        state.set("textarea", text, current());
      }
    },
    showArticle: helpSheet.showArticle,
    async showLocal(
      type: string,
      content: Value,
      fingerprint?: number,
      asWebsite = false
    ) {
      await start("small");
      messages.show(
        current() ?? main,
        type,
        content,
        localUser(asWebsite),
        fingerprint
      );
    },
    start,
    view,
  };
};

export type ChatController = ReturnType<typeof createChatController>;
