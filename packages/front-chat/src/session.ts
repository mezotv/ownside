import { every } from "@ownside/core/client";
import {
  compact,
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { connectAbly } from "./ably.js";
import { loadAssistant, openAssistant } from "./assistant.js";
import {
  applyStep,
  beginBot,
  changeBot,
  clearNote,
  delayOf,
  greet,
  isFlagged,
  openBot,
  readBot,
  readInit,
  setPhase,
} from "./bot.js";
import {
  endSession,
  isCurrent,
  loadProgress,
  resetState,
  saveActivity,
  settleThen,
} from "./context.js";
import type { Context } from "./context.js";
import {
  clearPush,
  endConversation,
  loadSettled,
  loadThread,
  poll,
  pushUnread,
  receiveMessage,
  scheduleSeen,
  setDelivery,
  setUnread,
} from "./conversation.js";
import { readMessage } from "./messages.js";
import {
  inputOf,
  isTreeActive,
  readNode,
  templateText,
  typeOf,
} from "./nodes.js";
import {
  applyBilling,
  findLogo,
  isOnline,
  loadSettings,
  readSettings,
} from "./settings.js";
import { isShown } from "./state.js";
import type { PastConversation } from "./state.js";
import { since } from "./times.js";
import { minute, second } from "./wire.js";

const startTimeout = 10 * second;
const tokenMargin = 300 * second;
const inactivityCheck = 10 * minute;
const idleCheck = 30 * minute;
const quietTime = 30 * minute;
const typingShort = 5 * second;
const typingLong = 30 * second;
const pushDelay = 4 * second;

export const tellVisible = ({ events, state }: Context) =>
  events.emit("visible", {
    is_window_visible: state.open && state.phase !== "shutdown",
  });

/** When the token expires. It is a signed record that only the service checks. */
const expiryOf = (token: string) => {
  const [, body = ""] = token.split(".");
  try {
    const text = atob(body.replaceAll("-", "+").replaceAll("_", "/"));
    return (numberOf(parseFields(text)?.exp) ?? 0) * second;
  } catch {
    return 0;
  }
};

interface Entry {
  /** The token of a conversation that the widget already left. */
  access?: string | undefined;
  conversation?: string | undefined;
  /** Finish even when the conversation ends. */
  lasting?: boolean;
  startNew?: boolean | undefined;
  user?: string | undefined;
  userHash?: string | undefined;
}
const identify = (
  { api, setup, state }: Context,
  {
    access = state.token,
    conversation,
    lasting = false,
    startNew,
    user,
    userHash = state.identity.userHash ?? setup.identity.userHash,
  }: Entry
) =>
  api.post(
    "/initialize",
    compact({
      conversation_id: conversation,
      front_chat_channel_token: state.settings?.channel,
      should_start_new_conversation: startNew,
      user_hash: userHash,
      user_id: user,
    }),
    { access, lasting, timeout: startTimeout }
  );
const takeIdentity = (context: Context, data: Fields) => {
  const { record, state } = context;
  const conversation = textOf(data.conversation_id);
  const token = textOf(data.token);
  const user = textOf(data.user_id);
  if (!conversation || !token || !user) {
    return false;
  }
  state.conversation = conversation;
  state.token = token;
  state.user = user;
  state.flags = fieldsOf(data.flags);
  state.verified = data.verified === true;
  if (record.get("user") !== undefined && record.get("user") !== user) {
    record.set("user", user);
  }
  return true;
};
const refreshToken = async (context: Context) => {
  const { state } = context;
  if (!state.token || expiryOf(state.token) - Date.now() > tokenMargin) {
    return;
  }
  const { data, ok } = await identify(context, {
    conversation: state.conversation,
    user: state.user,
  });
  if (ok && isCurrent(context, state) && takeIdentity(context, data)) {
    context.realtime?.close();
    delete context.realtime;
    // oxlint-disable-next-line no-use-before-define -- A new token opens the channel again.
    connect(context);
    void loadThread(context);
  }
};

const typingFor = (context: Context, time: number) => {
  context.state.typing = true;
  context.render();
  settleThen(context, "reply", time, () => {
    context.state.typing = false;
    context.render();
  });
};
const handleEvent = (context: Context, name: string, data: Fields) => {
  const { state } = context;
  switch (name) {
    case "client-chat_reply_precog_updated": {
      typingFor(context, typingShort);
      break;
    }
    case "chat_reply_precog_updated": {
      typingFor(context, typingLong);
      break;
    }
    case "client-optimistic_message_sent":
    case "message_sent": {
      const message = readMessage(data);
      if (message) {
        receiveMessage(context, message);
        if (name !== "message_sent") {
          context.events.emit("inbound");
        }
      }
      break;
    }
    case "error_importing_message": {
      setDelivery(context, textOf(data.message_id), "failed");
      break;
    }
    case "imported_message": {
      setDelivery(context, textOf(data.message_id), "delivered");
      break;
    }
    case "conversation_ended": {
      const id = data.front_chat_conversation_id;
      if (id === undefined || id === state.conversation) {
        setPhase(context, "ended");
      }
      break;
    }
    case "message_interpreted": {
      applyStep(context, "chatbot", data);
      break;
    }
    default: {
      break;
    }
  }
};

const wantsRealtime = ({ activity, state }: Context) =>
  state.open || state.verified || since(activity.last) < idleCheck;
/** Listen for messages once someone can be waiting for them. */
export const connect = (context: Context) => {
  const { api, session, state } = context;
  const { conversation, settings, user } = state;
  if (
    context.realtime ||
    !conversation ||
    !settings ||
    !user ||
    !state.ready ||
    !wantsRealtime(context)
  ) {
    return;
  }
  context.realtime = connectAbly({
    async authorize(channel) {
      const { data } = await api.post("/ably/auth", { rooms: [channel] });
      return textOf(data.token);
    },
    conversation,
    onClose: () => poll(context),
    onEvent: (name, data) => handleEvent(context, name, data),
    onOpen() {
      context.timers.get("poll")?.();
      loadSettled(context);
    },
    region: settings.region,
    signal: session.signal,
    user,
  });
};
/** Close the connection of a page that nobody uses. */
const rest = (context: Context) => {
  if (context.realtime && !wantsRealtime(context)) {
    context.realtime.close();
    delete context.realtime;
  }
};

const checkInactivity = async (context: Context) => {
  const { state } = context;
  const { settings, thread } = state;
  const sent = thread.messages.filter(
    ({ body, inbound, transcript }) => !inbound && !transcript && body
  );
  const [first] = thread.messages;
  if (
    !settings ||
    settings.keepOpen ||
    state.phase === "ended" ||
    !sent.length ||
    since(first?.time) < settings.refreshAfter ||
    since(sent.at(-1)?.time) < quietTime
  ) {
    return;
  }
  setPhase(context, "ended");
  await endConversation(context);
};

const readHistory = (data: Fields): PastConversation[] =>
  listOf(data.conversations).flatMap((value) => {
    const item = fieldsOf(value);
    const id = textOf(item.conversation_id);
    return id
      ? [
          {
            id,
            inbound: item.is_last_message_inbound === true,
            sender: textOf(item.last_sender_name) ?? "",
            text: textOf(item.last_message_body) ?? "",
            time: numberOf(item.updated_at) ?? 0,
            user: textOf(item.user_id) ?? "",
          },
        ]
      : [];
  });

const introduce = (context: Context, given: Fields) => {
  beginBot(context, "engage", given);
  setPhase(context, "engage");
  const { node } = context.state.engage;
  const input = inputOf(context.state.engage);
  greet(
    context,
    templateText(node?.data.message),
    delayOf(given),
    input?.kind === "choices" ? input.choices : []
  );
};
const startFlagged = async (context: Context, untouched: boolean) => {
  const { state } = context;
  const init = await readInit(context);
  if (!isCurrent(context, state)) {
    return;
  }
  if (init?.initType === "proactive_message") {
    introduce(context, init);
    return;
  }
  const tree = fieldsOf(init?.decisionTreeMetadata);
  if (init?.initType === "chatbot" && isTreeActive(tree) && untouched) {
    beginBot(context, "chatbot", init);
    const ended = typeOf(readNode(init.currentNode)) === "end";
    setPhase(context, ended ? "chat" : "chatbot");
    greet(context, textOf(init.welcomeMessage) ?? "", 0);
    return;
  }
  setPhase(context, "chat");
};
/** Decide what the visitor meets when the window opens. */
const decide = async (
  context: Context,
  dispatched: boolean,
  ended: boolean
) => {
  const { activity, api, state } = context;
  const { node, tree } = state.chatbot;
  const over =
    typeOf(node) === "end" && node?.data.shouldEndConversation === true;
  if (ended || over) {
    setPhase(context, "ended");
    return;
  }
  if (dispatched && !state.assistant.done) {
    setPhase(context, "assistant");
    return;
  }
  const untouched =
    !state.thread.messages.length &&
    activity.last === undefined &&
    !state.thread.messages.some(({ transcript }) => transcript);
  if (isFlagged(context)) {
    await startFlagged(context, untouched);
    return;
  }
  const { data } = await api.post("/initial-message", {
    front_chat_conversation_id: state.conversation,
  });
  if (!isCurrent(context, state)) {
    return;
  }
  const initial = fieldsOf(data.decisionTreeMetadata);
  if (isTreeActive(initial) && readNode(data.currentNode) && untouched) {
    introduce(context, data);
    return;
  }
  const talks = isTreeActive(tree) && untouched;
  setPhase(context, talks ? "chatbot" : "chat");
  greet(context, textOf(data.welcomeMessage) ?? "", 0);
};

const takeTree = (context: Context, given: Fields) => {
  const { state } = context;
  const tree = isFields(given.decisionTreeMetadata)
    ? given.decisionTreeMetadata
    : undefined;
  const kept = readBot(context, "chatbot");
  const same =
    tree?.id === kept.tree?.id && tree?.dataHash === kept.tree?.dataHash;
  if (same && kept.tree) {
    state.chatbot = kept;
  }
  if (tree) {
    changeBot(context, "chatbot", { tree });
  }
};

const watchClock = (context: Context) => {
  const { signal } = context.session;
  every(signal, minute, () => {
    const { settings } = context.state;
    if (settings) {
      context.state.online = !settings.hideOutsideHours || isOnline(settings);
    }
    void refreshToken(context);
    context.render();
  });
  every(signal, inactivityCheck, () => {
    void checkInactivity(context);
  });
  every(signal, idleCheck, () => rest(context));
};

const warnHidden = () =>
  console.warn("[Front] The chat stays hidden outside office hours.");

const enter = async (context: Context, startNew: boolean | undefined) => {
  const { record, setup, state } = context;
  const known = setup.identity.userId ?? record.get("user");
  const conversation = record.get("conversation");
  let answer = await identify(context, { conversation, startNew, user: known });
  const refused =
    answer.status === 403 && conversation && setup.identity.userHash;
  if (refused && isCurrent(context, state)) {
    record.remove("conversation");
    answer = await identify(context, { startNew, user: known });
  }
  return answer;
};

const loadLogo = async (context: Context) => {
  const { chatId, session, state } = context;
  const logo = await findLogo(chatId, session.signal);
  if (logo && isCurrent(context, state)) {
    state.logo = logo;
    context.render();
  }
};

/** Only a conversation that had messages can have an end. */
const loadMetadata = async (
  { activity, api, state }: Context,
  channel: string
) => {
  if (activity.last === undefined && !state.thread.messages.length) {
    return;
  }
  const conversation = encodeURIComponent(state.conversation ?? "");
  return await api.get(
    `/${conversation}/metadata/${encodeURIComponent(channel)}`
  );
};

/** What was kept belongs to another account. The original only keeps the number of visits. */
const leaveChannel = (context: Context) => {
  const { visits } = context.activity;
  context.record.leave();
  loadProgress(context);
  if (visits) {
    saveActivity(context, { visits });
  }
};

/** Start one conversation: who the visitor is, what was said, and who answers. */
const begin = async (context: Context, startNew: boolean | undefined) => {
  const { api, chatId, record, session, setup } = context;
  const { signal } = session;
  const remote = await loadSettings(chatId, signal);
  if (signal.aborted) {
    return;
  }
  if (!remote) {
    throw new Error("The settings of this chat could not be loaded.");
  }
  const { state } = context;
  const settings = readSettings(remote, setup);
  state.settings = settings;
  state.identity = { ...setup.identity };
  state.captured = Boolean(setup.identity.email);
  state.privacyHidden = record.get("privacy") === "dismissed";
  if (record.get("channel") !== settings.channel) {
    leaveChannel(context);
  }
  state.online = !settings.hideOutsideHours || isOnline(settings);
  const entry = await enter(context, startNew);
  if (signal.aborted) {
    return;
  }
  if (!entry.ok || !takeIdentity(context, entry.data)) {
    throw new Error("The chat service refused this visitor.");
  }
  const dispatched = entry.data.automation_type === "ai_dispatcher";
  const [billing, chatbot] = await Promise.all([
    api.get("/billing_settings"),
    api.get("/chatbot_settings"),
    loadThread(context),
    ...(dispatched ? [loadAssistant(context)] : []),
  ]);
  if (signal.aborted) {
    return;
  }
  if (!chatbot.ok) {
    throw new Error("The settings of the chatbot could not be loaded.");
  }
  applyBilling(settings, billing.data);
  takeTree(context, chatbot.data);
  const metadata = await loadMetadata(context, settings.channel);
  const history = await api.get("/conversation-history");
  if (signal.aborted) {
    return;
  }
  state.history = readHistory(history.data);
  await checkInactivity(context);
  if (signal.aborted) {
    return;
  }
  await decide(
    context,
    dispatched,
    metadata?.data.isConversationEnded === true || state.phase === "ended"
  );
  if (signal.aborted) {
    return;
  }
  if (settings.hasLogo) {
    void loadLogo(context);
  }
  state.ready = true;
  if (!state.online) {
    warnHidden();
  }
  watchClock(context);
};

/** Tell a native app that shows the chat in a web view. */
const tellApp = (name: string, data: Fields) => {
  const host: Window & {
    AndroidNativeBridge?: { postMessage?: (text: string) => void };
    webkit?: {
      messageHandlers?: {
        NativeBridge?: { postMessage: (text: string) => void };
      };
    };
  } = window;
  const text = JSON.stringify({ data, name });
  host.webkit?.messageHandlers?.NativeBridge?.postMessage(text);
  host.AndroidNativeBridge?.postMessage?.(text);
};

const showNow = (context: Context) => {
  const { state } = context;
  if (state.settings?.expandOnShow) {
    state.expanded = true;
  }
  if (state.ready && state.online && state.phase !== "shutdown") {
    void loadThread(context);
  }
  connect(context);
  scheduleSeen(context);
  context.render();
};

/** Answers whether the conversation began. Work that ended in the meantime leaves no trace. */
export const start = async (
  context: Context,
  startNew = context.setup.startNew
) => {
  if (context.lifetime.aborted) {
    return false;
  }
  endSession(context);
  resetState(context);
  loadProgress(context);
  const { session, setup } = context;
  try {
    await begin(context, startNew);
  } catch (error) {
    if (!session.signal.aborted) {
      console.error(
        "[Front][init] App was not initialized properly.",
        error instanceof Error ? error.message : ""
      );
      setPhase(context, "shutdown");
      tellApp("handle_unrecoverable_error", {});
    }
    return false;
  }
  if (session.signal.aborted) {
    return false;
  }
  const { state } = context;
  saveActivity(context, { visits: context.activity.visits + 1 });
  tellApp("initialize_front_chat", { conversationId: state.conversation });
  setup.completed?.();
  if (state.open) {
    showNow(context);
  } else if (setup.showOnLaunch) {
    // oxlint-disable-next-line no-use-before-define -- The page can ask to open the window at once.
    show(context);
  }
  connect(context);
  if (state.settings?.pushes) {
    settleThen(context, "push", pushDelay, () => pushUnread(context));
  }
  context.render();
  return true;
};

export const show = (context: Context) => {
  const { state } = context;
  const opened = !state.open;
  state.open = true;
  if (opened) {
    tellVisible(context);
  }
  showNow(context);
};
export const hide = (context: Context) => {
  const { state } = context;
  if (!state.open) {
    return;
  }
  state.open = false;
  state.expanded = false;
  state.restarting = false;
  tellVisible(context);
  context.render();
};
/** The visitor opens the window from the launcher or the bubble above it. */
export const openWindow = (context: Context) => {
  clearNote(context);
  show(context);
};

/** Leave the conversation, and forget the visitor when the page asks for it. */
export const shutdown = (context: Context, forget: boolean) => {
  const { record, state } = context;
  const { identity, open, settings, token, verified } = state;
  endSession(context);
  resetState(context);
  const conversation = record.get("conversation");
  const next = context.state;
  next.open = false;
  next.phase = "shutdown";
  if (settings) {
    next.settings = settings;
  }
  if (forget) {
    record.clear();
    loadProgress(context);
  }
  if (open) {
    tellVisible(context);
  }
  context.render();
  const { userHash, userId } = identity;
  if (forget && verified && userHash && userId) {
    // The next visitor of this browser must not get this conversation.
    void identify(context, {
      access: token,
      conversation,
      lasting: true,
      startNew: true,
      user: userId,
      userHash,
    });
  }
};

type RestartOrigin =
  | "restart_from_conversation_history"
  | "restart_from_ended_footer"
  | "restart_from_window_header";
/** End the conversation and begin a new one in the open window. */
export const restart = async (context: Context, origin?: RestartOrigin) => {
  const { state } = context;
  if (state.phase === "shutdown") {
    // The original forgets the visitor here and stays down.
    context.record.clear();
    loadProgress(context);
    return;
  }
  const { verified } = state;
  if (origin) {
    context.reports.add("visitor_interacted", {
      meta: { interaction_type: origin },
    });
  }
  state.restarting = false;
  if (state.phase === "chat" && state.thread.messages.length) {
    await endConversation(context);
    if (!isCurrent(context, state)) {
      return;
    }
  }
  const { userHash, userId } = state.identity;
  if (verified && userHash && userId) {
    await identify(context, {
      conversation: context.record.get("conversation"),
      startNew: true,
      user: userId,
      userHash,
    });
    if (!isCurrent(context, state)) {
      return;
    }
  }
  context.record.clear();
  const { open } = context.state;
  if (!(await start(context, verified))) {
    return;
  }
  clearPush(context);
  setUnread(context, 0);
  if (!open) {
    show(context);
  }
};

/** The thread came on screen, or shows another kind of conversation now. */
export const threadMounted = (context: Context, changed: boolean) => {
  const { state } = context;
  // The end can arrive during a load that does not know about it yet.
  void loadThread(context, {
    force: changed && state.phase === "ended",
  });
  scheduleSeen(context);
  openBot(context);
  if (state.phase === "assistant" && !state.assistant.busy) {
    void openAssistant(context);
  }
};
/** Remember the visitor once they saw the window. */
export const windowMounted = ({ record, state }: Context) => {
  const kept = [
    ["user", state.user],
    ["conversation", state.conversation],
    ["channel", state.settings?.channel],
  ] as const;
  for (const [name, value] of kept) {
    if (value && record.get(name) === undefined) {
      record.set(name, value);
    }
  }
};

/** Follow the page: focus, visibility, and what other tabs store. */
export const watchPage = (context: Context) => {
  const signal = context.lifetime;
  const back = () => {
    if (!document.hidden) {
      context.title.stop();
      scheduleSeen(context);
    }
  };
  window.addEventListener("focus", back, { signal });
  document.addEventListener("visibilitychange", back, { signal });
  window.addEventListener(
    "storage",
    ({ key, newValue, oldValue }) => {
      const { state } = context;
      if (
        key !== context.record.statusKey ||
        state.flags["chat-sync-status-using-local-storage"] !== true
      ) {
        return;
      }
      const before = fieldsOf(parseValue(oldValue));
      const after = fieldsOf(parseValue(newValue));
      if (before.fccid !== after.fccid || before.fcce !== after.fcce) {
        setPhase(context, "ended");
      }
    },
    { signal }
  );
};
export const isOpenThread = ({ state }: Context) =>
  isShown(state) && state.page.name === "main";
