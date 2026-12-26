import { compact, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  cancelTask,
  isCurrent,
  saveActivity,
  saveRead,
  senderOf,
  settleThen,
} from "./context.js";
import type { Context, Reader } from "./context.js";
import { mergeMessages, plainText, readMessage } from "./messages.js";
import type { Attachment, Delivery, Message } from "./messages.js";
import { isShown, refreshed, senderName } from "./state.js";
import type { PastConversation, Push } from "./state.js";
import { since } from "./times.js";
import { minute, second, webhook } from "./wire.js";

const mostUnread = 100;
const seenDelay = 5 * second;
const seenBatch = 20;
const loadDelay = 5 * second;
const pollDelay = 15 * second;
const pollWindow = 10 * minute;
const recentInbound = 2 * minute;
const sendTimeout = 240 * second;
const typingSpacing = second;
/** Answers after which asking again makes things worse. */
const stopPolling = new Set([429, 503, 504, 509]);

/** The original tells the page only of messages from the account, not of a reset. */
export const tellUnread = ({ events, state }: Context) => {
  events.emit("unread", {
    source: state.phase === "chatbot" ? "chatbot" : "user",
    unread_count: state.unread,
  });
};
export const setUnread = (context: Context, count: number, name = "") => {
  const { state, title } = context;
  const next = Math.min(mostUnread, Math.max(0, count));
  if (next === state.unread) {
    return;
  }
  const more = next > state.unread;
  state.unread = next;
  context.render();
  if (!more) {
    title.stop();
  } else if (document.hidden || !isShown(state)) {
    title.start(name ? `${name} says...` : "You have a message");
  }
};
export const clearPush = (context: Context) => {
  delete context.state.push;
  context.render();
};
/** Show the bubble above the launcher. One message counts once. */
export const showPush = (context: Context, push: Push) => {
  const { state } = context;
  const known = state.push?.id === push.id;
  state.push = push;
  context.render();
  if (!known) {
    setUnread(context, state.unread + 1, push.name);
  }
};

const pushOf = (context: Context, message: Message): Push => ({
  ...(message.author.avatar && { avatar: message.author.avatar }),
  body: message.body || " ",
  id: message.id,
  name: senderName(context.state, message.author.name),
});

/** Keep the list of conversations current without asking the service. */
export const noteLatest = (
  context: Context,
  latest: Pick<PastConversation, "inbound" | "sender" | "text" | "time">
) => {
  const { state } = context;
  const text = plainText(latest.text);
  if (!text) {
    return;
  }
  state.history = state.history.map((item) =>
    item.id === state.conversation && latest.time >= item.time
      ? { ...item, ...latest, text }
      : item
  );
};

const setMessages = (context: Context, messages: readonly Message[]) => {
  context.state.thread = { ...context.state.thread, messages };
  context.render();
};
export const updateMessage = (
  context: Context,
  id: string,
  change: Partial<Message>
) => {
  setMessages(
    context,
    context.state.thread.messages.map((message) =>
      message.id === id ? { ...message, ...change } : message
    )
  );
};
export const setDelivery = (
  context: Context,
  id: string | undefined,
  delivery: Delivery
) => {
  if (id !== undefined) {
    updateMessage(context, id, { delivery });
  }
};

const reportSeen = async (context: Context) => {
  const { api, state } = context;
  const { conversation, settings } = state;
  const unseen = state.thread.messages
    .filter(({ inbound, opened }) => inbound && !opened)
    .map(({ id }) => id);
  if (!conversation || !settings || !unseen.length) {
    return;
  }
  const seen = new Set(unseen);
  setMessages(
    context,
    state.thread.messages.map((message) =>
      seen.has(message.id) ? { ...message, opened: true } : message
    )
  );
  clearPush(context);
  setUnread(context, 0);
  const batches = Array.from(
    { length: Math.ceil(unseen.length / seenBatch) },
    (_, index) => unseen.slice(index * seenBatch, (index + 1) * seenBatch)
  );
  await Promise.all(
    batches.map((messageIds) =>
      api.put("/seen", {
        front_chat_channel_token: settings.channel,
        front_chat_conversation_id: conversation,
        messageIds,
      })
    )
  );
};
/** Tell the account what the visitor saw, once they had the time to see it. */
export const scheduleSeen = (context: Context) => {
  const { state } = context;
  if (!isShown(state) || document.hidden || state.page.name !== "main") {
    return;
  }
  settleThen(context, "seen", seenDelay, () => {
    void reportSeen(context);
  });
};

/** The visitor has the newest message on screen. */
export const markRead = (context: Reader) => {
  const { read, state } = context;
  const { conversation } = state;
  const time = state.thread.messages.findLast(
    ({ transcript }) => !transcript
  )?.time;
  if (
    conversation &&
    time !== undefined &&
    (read.conversation !== conversation || read.time < time)
  ) {
    saveRead(context, { conversation, time });
  }
};

const newestFromVisitor = (messages: readonly Message[]) =>
  Math.max(
    0,
    ...messages.filter(({ inbound }) => !inbound).map(({ time }) => time)
  );

/** Load the conversation. A load that is under way answers for the next one. */
export const loadThread = async (
  context: Context,
  { force = false, older }: { force?: boolean; older?: string | undefined } = {}
) => {
  const { api, loads, session, state } = context;
  const { conversation } = state;
  if (!conversation || (loads.busy && !force)) {
    return false;
  }
  loads.busy = true;
  state.thread = { ...state.thread, loading: true };
  const { data, ok, status } = await api.get(
    `/conversations/${encodeURIComponent(conversation)}${older === undefined ? "" : `?last_key=${encodeURIComponent(older)}`}`
  );
  if (session.signal.aborted) {
    return false;
  }
  loads.busy = false;
  if (stopPolling.has(status)) {
    cancelTask(context, "poll");
  }
  const messages = listOf(data.messages).flatMap(
    (item) => readMessage(item) ?? []
  );
  const next = textOf(data.last_key);
  const { older: _previous, ...thread } = state.thread;
  state.thread = {
    ...thread,
    loaded: true,
    loading: false,
    messages: ok ? mergeMessages(thread.messages, messages) : thread.messages,
    ...(next && { older: next }),
  };
  const newest = state.thread.messages.at(-1);
  if (newest) {
    noteLatest(context, {
      inbound: newest.inbound,
      sender: newest.author.name,
      text: newest.body,
      time: newest.time,
    });
  }
  if (ok && context.read.conversation !== conversation) {
    saveRead(context, { conversation, time: newestFromVisitor(messages) });
  }
  context.render();
  scheduleSeen(context);
  return ok;
};
/** Load once, however often the connection opens within a while. */
export const loadSettled = (context: Context) => {
  const { loads } = context;
  const quiet = Date.now() - loads.at >= loadDelay;
  loads.at = Date.now();
  if (quiet) {
    void loadThread(context);
  }
};

const playSound = ({ sound, state }: Context) => {
  const when = state.settings?.sound.when;
  const away = document.hidden || !document.hasFocus() || !isShown(state);
  if (
    state.settings &&
    !state.muted &&
    (when === "always" || (when === "when_unfocused" && away))
  ) {
    sound.play(state.settings.sound.name);
  }
};

/** Take a message that the service pushed. */
export const receiveMessage = (context: Context, message: Message) => {
  const { state } = context;
  const known = state.thread.messages.some(({ id }) => id === message.id);
  state.typing = false;
  setMessages(context, mergeMessages(state.thread.messages, [message]));
  if (known) {
    return;
  }
  noteLatest(context, {
    inbound: message.inbound,
    sender: message.author.name,
    text: message.body,
    time: message.time,
  });
  if (message.inbound) {
    if (state.push?.id !== message.id) {
      showPush(context, pushOf(context, message));
      tellUnread(context);
    }
    playSound(context);
    scheduleSeen(context);
  }
  context.render();
};

const needsPolling = ({ activity, state }: Context) =>
  state.open || since(activity.last) < pollWindow;
/** Ask for messages while the realtime connection is away. */
export const poll = (context: Context) => {
  settleThen(context, "poll", pollDelay, () => {
    void (async () => {
      if (!needsPolling(context)) {
        return;
      }
      const { session, state } = context;
      const known = new Set(state.thread.messages.map(({ id }) => id));
      poll(context);
      await loadThread(context);
      if (session.signal.aborted) {
        return;
      }
      const fresh = state.thread.messages.filter(
        ({ id, inbound, time }) =>
          inbound && !known.has(id) && since(time) < recentInbound
      );
      const latest = fresh.at(-1);
      if (latest) {
        state.push = pushOf(context, latest);
        setUnread(context, state.unread + fresh.length, state.push.name);
        tellUnread(context);
        playSound(context);
        context.render();
      }
    })();
  });
};

export interface Outgoing {
  attachments?: readonly Attachment[];
  auto?: boolean;
  /** Extra headers and members that a chatbot answer carries. */
  bot?: Fields;
  capture?: boolean;
  email?: string;
  id?: string;
  text?: string;
  transcript?: readonly Fields[];
}

const fileFields = ({ address, mime, name, size }: Attachment): Fields => ({
  download_url: address,
  file_name: name,
  file_size: size,
  mime_type: mime,
});
/** Post a message to the webhook of the channel. */
export const deliver = (
  context: Context,
  id: string,
  outgoing: Outgoing,
  extra: Fields = {}
) => {
  const { api, state } = context;
  const { attachments, bot, capture, email, text, transcript } = outgoing;
  const message = compact({
    attachments: attachments?.map(fileFields),
    date: Date.now(),
    decision_tree_responses: transcript && [...transcript],
    front_chat_conversation_id: state.conversation,
    front_chat_page_url: location.href,
    id,
    is_email_capture: capture,
    sender: capture
      ? { ...senderOf(context, email), contact: { customFields: {} } }
      : senderOf(context, email),
    text,
    user_agent: navigator.userAgent,
    ...bot,
    ...extra,
  });
  return api.post(
    `${webhook}/${encodeURIComponent(state.settings?.channel ?? "")}`,
    { message },
    { bot: Boolean(bot), lasting: true, timeout: sendTimeout }
  );
};

const askForEmail = (context: Context) => {
  settleThen(context, "email", second, () => {
    const { state } = context;
    if (state.settings?.email.asks && !state.captured && !state.verified) {
      state.emailPrompt = "ask";
      context.render();
    }
  });
};
const noteActivity = (context: Context) =>
  saveActivity(context, { last: Date.now() });

/** Send a message and keep it in the thread with its state. */
export const sendMessage = async (context: Context, outgoing: Outgoing) => {
  const { state } = context;
  const { attachments = [], auto, capture, email, text = "" } = outgoing;
  const failed = state.thread.messages.filter(
    (message) => message.auto && message.delivery === "failed"
  );
  const id = outgoing.id ?? crypto.randomUUID();
  const message: Message = {
    attachments,
    author: { id: state.user ?? "", name: "" },
    ...(auto && { auto }),
    body: text,
    delivery: "sending",
    id,
    inbound: false,
    time: Date.now(),
    ...(outgoing.transcript && { transcript: outgoing.transcript }),
  };
  if (capture) {
    state.captured = true;
    if (email) {
      state.identity = { ...state.identity, email };
    }
  } else {
    setMessages(context, [
      ...state.thread.messages.filter((item) => item.id !== id),
      message,
    ]);
    noteActivity(context);
    noteLatest(context, {
      inbound: false,
      sender: state.identity.name ?? "Visitor",
      text,
      time: message.time,
    });
  }
  const resend = async (item: Message) => {
    const again = await deliver(
      context,
      item.id,
      {
        ...(item.body && { text: item.body }),
        ...(item.transcript && { transcript: item.transcript }),
      },
      { sent: true }
    );
    setDelivery(context, item.id, again.ok ? "sent" : "failed");
  };
  await Promise.all(failed.map(resend));
  if (!isCurrent(context, state)) {
    return false;
  }
  const answer = await deliver(context, id, outgoing);
  if (!isCurrent(context, state)) {
    return answer.ok;
  }
  const time = numberOf(answer.data.timestamp);
  updateMessage(context, id, {
    delivery: answer.ok ? "sent" : "failed",
    ...(time !== undefined && { time }),
  });
  if (!capture && !outgoing.transcript) {
    askForEmail(context);
  }
  return answer.ok;
};
/** Send what the visitor wrote, and show it early to the account when it asks for that. */
export const sendText = (context: Context, text: string) => {
  const { realtime, state } = context;
  const id = crypto.randomUUID();
  if (state.flags["chat-widget-to-client-optimistic-messages"] === true) {
    realtime?.publish("client-chat_optimistic_message", {
      chatConversationId: state.conversation,
      id,
      sender: { handle: state.user },
      sentAt: Date.now(),
      text,
    });
  }
  return sendMessage(context, { id, text });
};

/** Keep an email address, so that the account can answer later. */
export const captureEmail = (context: Context, email: string) => {
  const { state } = context;
  state.emailForm = false;
  state.emailPrompt = "thanks";
  context.render();
  return sendMessage(context, { capture: true, email });
};

/** Tell the account that the visitor types, at most once a second. */
export const noteTyping = (context: Context) => {
  const { realtime, state, timers } = context;
  const publish = () =>
    realtime?.publish("client-chat_precog_updated", {
      chat_conversation_id: state.conversation,
    });
  settleThen(context, "typed", second / 2, () => {
    clearPush(context);
    setUnread(context, 0);
  });
  const now = Date.now();
  const { typed } = context;
  const paused = now - typed.last >= typingSpacing;
  const due = now - typed.sent >= typingSpacing;
  typed.last = now;
  if (!timers.has("typing") && (paused || due)) {
    publish();
    typed.sent = now;
    typed.again = false;
  } else {
    typed.again = true;
  }
  if (!timers.has("typing")) {
    settleThen(context, "typing", typingSpacing, () => {
      timers.delete("typing");
      if (typed.again) {
        publish();
        typed.sent = Date.now();
        typed.again = false;
      }
    });
  }
};

/** Tell the service that the visitor left this conversation. */
export const endConversation = async ({ api, state }: Context) => {
  await api.post(
    "/end_conversation",
    {
      conversation_id: state.conversation,
      front_chat_channel_token: state.settings?.channel,
    },
    { lasting: true }
  );
};

/** Load older messages when the visitor reaches the top. */
export const loadOlder = (context: Context) => {
  settleThen(context, "older", second / 2, () => {
    const { state } = context;
    if (!refreshed(state) || state.thread.older) {
      void loadThread(context, { older: state.thread.older });
    }
  });
};

/** Show the oldest message that the visitor has not read. */
export const pushUnread = (context: Context) => {
  const { read, state } = context;
  const { settings, thread } = state;
  const first = thread.messages.find(
    ({ inbound, opened, time }) => inbound && !opened && time > read.time
  );
  if (
    first &&
    settings?.pushes &&
    settings.welcome !== "hidden" &&
    state.phase === "chat" &&
    !state.push &&
    !isShown(state)
  ) {
    state.push = pushOf(context, first);
    if (state.flags["chat-dynamic-unread-count"] === true) {
      const waiting = thread.messages.filter(
        ({ inbound, opened, time }) => inbound && !opened && time > read.time
      );
      setUnread(context, waiting.length, state.push.name);
    }
    context.render();
  }
};
