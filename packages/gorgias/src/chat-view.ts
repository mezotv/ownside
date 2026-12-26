import { fieldsOf, isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { ChatMessage } from "@ownside/widget/chat";
import { element } from "@ownside/widget/dom";

import { paths } from "./app.js";
import type { App, OpenView, View } from "./app.js";
import { describeAuthor } from "./authors.js";
import {
  formType,
  isAssistant,
  metadataOf,
  presentMessage,
  ratingOf,
  textContent,
} from "./content.js";
import type { StoredMessage } from "./content.js";
import { createDialogue, plainHistory } from "./dialogue.js";
import { emailError } from "./email.js";
import { describeJoining } from "./joining.js";
import { promiseReply } from "./replies.js";
import type { Promised } from "./replies.js";
import { say } from "./sending.js";
import { drawVideo, splitVideos } from "./video.js";

const day = 24 * 60 * 60_000;
const noticeTime = 3000;

/** A line with the date above the messages of an earlier day. */
const dayLines = (
  { texts }: App,
  messages: readonly StoredMessage[]
): ChatMessage[] => {
  const known = new Set([new Date().toDateString()]);
  return messages.flatMap(({ created }) => {
    const date = new Date(created);
    const name = date.toDateString();
    if (known.has(name)) {
      return [];
    }
    known.add(name);
    const value = date.toLocaleDateString(texts.language.replace("cz", "cs"), {
      day: "numeric",
      month: "long",
    });
    return {
      author: "system",
      content: { type: "text", value },
      id: `day:${name}`,
      time: date.getTime() - 1,
    };
  });
};

/**
 * Say that links leave the page. Without a choice of the page only the links in the
 * text of a message get such a name, as in the original.
 */
const nameLinks = (messages: Element, isChosen: boolean) => {
  const links = isChosen ? "a[href]" : ".bubble a[href]";
  for (const link of messages.querySelectorAll(links)) {
    const name = link.getAttribute("aria-label") ?? link.textContent.trim();
    if (name && !/new tab/iu.test(name)) {
      link.setAttribute("aria-label", `${name} (opens in a new tab)`);
    }
  }
};

/** Questions of the account that a visitor can send with one press. */
export const suggestions = ({
  account,
  conversation,
  features,
  texts,
}: App) => {
  const { last } = conversation;
  const quiet = !last || Date.now() - Date.parse(last.created) > day;
  return quiet &&
    !features.assistant() &&
    texts.language === account.primaryLanguage
    ? account.quickReplies
    : [];
};
export const suggest = (app: App, text: string) =>
  say(app, { messageSource: "live-chat", text });

/** Questions that the assistant offers below its last answer. */
const followUps = ({ account, conversation }: App) =>
  account.flag("chat-client-follow-up-suggestions-enabled")
    ? conversation.followUps.map(({ text }) => textOf(text) ?? "")
    : [];
const askFollowUp = (app: App, index: number) => {
  const { conversation, track } = app;
  const { text, type } = conversation.followUps[index] ?? {};
  const words = textOf(text);
  if (words === undefined) {
    return;
  }
  const number = conversation.list.at(-1)?.number;
  if (type === "dynamic_follow_up") {
    say(app, {
      ...textContent(words),
      metadata: { selectedSmartFollowUpIndex: index },
    });
  }
  if (number !== undefined) {
    track("smart-follow-ups-clicked", {
      metadata: {
        messages: [{ id: String(number) }],
        smartFollowUps: [{ name: words }],
      },
    });
  }
};

/** A first message that waits for an estimate before agents see it. */
const beginPromise = (
  app: App,
  state: Fields,
  signal: AbortSignal
): Promised | undefined => {
  if (!isFields(state.first)) {
    return undefined;
  }
  const dialogue = createDialogue(app, signal);
  dialogue.shopper(state.first);
  return promiseReply(app, {
    dialogue,
    onEmail: () =>
      app.go(paths.offline, {
        flow: "BASIC_LONG_WAIT_TIME",
        messages: plainHistory(dialogue),
      }),
    onReady(history) {
      app.conversation.notePending();
      if (isFields(state.request)) {
        // An order request brings its own details.
        app.handOver("pending-live-chat-init", {
          botName: app.account.name,
          messageHistory: plainHistory(dialogue),
          metadata: { ...state.request, currentUrl: window.location.href },
        });
        return;
      }
      app.handOver("pending-live-chat-init", {
        botName: app.account.name,
        messageHistory: app.conversation.history(history, true),
        metadata: app.metadata.message(),
      });
    },
  });
};

/** Show the answer to a form as something the visitor said. */
const answeredForm = (
  message: StoredMessage,
  shown: ChatMessage
): ChatMessage[] => {
  const value = formType(message) && textOf(message.content.capturedValue);
  if (!value) {
    return [shown];
  }
  const { field: _field, ...rest } = shown;
  const answer: ChatMessage = {
    author: "visitor",
    content: { type: "text", value },
    id: `${message.id}-captured`,
    ...(rest.time !== undefined && { time: rest.time }),
  };
  return rest.content ? [rest, answer] : [answer];
};

const isUnfinished = ({ content }: StoredMessage) =>
  fieldsOf(content.helpdeskMetadata).ai_agent_message_type ===
  "intermediate_response";

/** Keep the message list in line with the stored conversation. */
const createDrawing = (app: App) => {
  const { chat, conversation, features, texts } = app;
  const errors = new Map<string, { error: string; value: string }>();
  const asked = new Set<string>();
  let drawn = new Set<string>();
  const offersRating = (message: StoredMessage) =>
    features.assistant() &&
    isAssistant(message) &&
    message.number !== undefined &&
    message === conversation.list.findLast(({ fromAgent }) => fromAgent) &&
    !isUnfinished(message);
  const bodies = new Map<string, HTMLElement | undefined>();
  /** Videos and products of a message, built once. */
  const bodyOf = (message: StoredMessage) => {
    const { content, id } = message;
    if (bodies.has(id)) {
      return bodies.get(id);
    }
    const { urls } = splitVideos(textOf(content.html) ?? "");
    const videos = urls.map((url) =>
      drawVideo(
        url,
        () => {
          if (metadataOf(message).campaigns) {
            app.track("campaign-link-clicked", {
              campaign_link: url,
              origin: "campaign",
            });
          }
        },
        app.signal
      )
    );
    const products = app.products.drawMessage(message);
    const parts = [...videos, products, app.drawCampaignExtras(message)].filter(
      isPresent
    );
    const body =
      parts.length > 0
        ? element("div", { class: "body" }, ...parts)
        : undefined;
    bodies.set(id, body);
    return body;
  };
  const present = (message: StoredMessage) => {
    const body = bodyOf(message);
    const field = errors.get(message.id);
    const rated =
      message.fromAgent && !isUnfinished(message)
        ? ratingOf(message)
        : undefined;
    return answeredForm(
      message,
      presentMessage(message, {
        author: (sender) => describeAuthor(app, sender),
        ...(body && { body }),
        cardLabel: texts.app("showDetailsButtonLabel"),
        ...(field && { field }),
        offerRating: offersRating(message),
        ...(rated && { rated }),
        ...(asked.has(message.id) && { rating: "asked" }),
        texts,
      })
    );
  };
  const drawSuggestions = () => {
    const quick = suggestions(app).map((label) => ({
      id: `quick:${label}`,
      label,
    }));
    const choices = app.assistant.choices.map(({ label }, index) => ({
      id: `choice:${index}`,
      label,
    }));
    const questions = followUps(app);
    const actions = [
      ...(choices.length > 0 ? choices : quick),
      ...questions.map((label, index) => ({ id: `follow:${index}`, label })),
    ];
    if (actions.length === 0) {
      chat.messages.remove("quick-replies");
      return;
    }
    chat.messages.upsert({ actions, author: "agent", id: "quick-replies" });
    const number = conversation.list.at(-1)?.number;
    if (questions.length > 0 && number !== undefined) {
      app.sight.followUps(String(number), questions, "quick-replies");
    }
  };
  return {
    asked,
    draw() {
      const joining = describeJoining(app);
      const { list } = conversation;
      const answer = list.findLastIndex(({ fromAgent }) => fromAgent);
      const question = list.findLastIndex(
        ({ fromAgent }, index) => index < answer && !fromAgent
      );
      const visible = app.showsLatest ? list.slice(question + 1) : list;
      const messages = [
        ...dayLines(app, visible),
        ...visible.flatMap(present),
        ...(joining ? [joining] : []),
      ];
      const current = new Set(messages.map(({ id }) => id));
      for (const id of drawn) {
        if (!current.has(id)) {
          chat.messages.remove(id);
        }
      }
      for (const message of messages) {
        chat.messages.upsert(message);
        if (message.field?.type === "email" && !drawn.has(message.id)) {
          app.emailAsked();
        }
      }
      drawn = current;
      drawSuggestions();
      const { linksInNewPage } = app.settings;
      if (linksInNewPage !== false) {
        nameLinks(chat.messages.element, linksInNewPage === true);
      }
      app.sight.check(conversation.list);
      app.products.update(list);
      const { activity } = app.assistant;
      chat.messages.setTyping(
        conversation.typing ?? (activity ? app.account.name : null),
        activity
      );
    },
    errors,
  };
};

/** The conversation with the agents. */
export const openChatView: OpenView = (app, state, signal): View => {
  const { chat, conversation, texts } = app;
  let promise = beginPromise(app, state, signal);
  const { asked, draw, errors } = createDrawing(app);
  const refresh = () => {
    if (promise && !conversation.isEmpty) {
      promise = undefined;
      chat.messages.clear();
    }
    if (!promise) {
      draw();
    }
  };
  if (!promise) {
    chat.showMessages();
    chat.messages.clear();
    draw();
  }
  const top = chat.messages.element.parentElement;
  top?.addEventListener(
    "scroll",
    () => {
      // A list that shrinks until it fits also jumps to its start.
      const overflows = top.scrollHeight > top.clientHeight;
      if (top.scrollTop === 0 && overflows && !conversation.isEmpty) {
        conversation.requestHistory();
      }
    },
    { signal }
  );
  const answerForm = (id: string, value: string) => {
    const stored = conversation.get(id);
    if (!stored || !formType(stored)) {
      return;
    }
    const wantsEmail = stored.content.fieldCaptureType !== "string";
    const error = wantsEmail ? emailError(app, value) : undefined;
    if (error) {
      errors.set(id, { error, value });
      draw();
      return;
    }
    errors.delete(id);
    conversation.capture(stored, value);
    if (wantsEmail) {
      app.reportEmail(value);
      app.emailTaken();
      app.assistant.onEmail();
    }
  };
  const rate = (stored: StoredMessage, id: string) => {
    if (id === "rate:negative") {
      asked.add(stored.id);
      draw();
      return;
    }
    const reason = id.split(":").at(2);
    asked.delete(stored.id);
    conversation.rate(
      stored,
      reason === undefined ? "positive" : "negative",
      reason || undefined
    );
    app.notify(texts.portal("feedbackSubmitted"), noticeTime);
  };
  return {
    attachments: true,
    look: "conversation",
    onAction(message, { id }) {
      if (promise?.onAction(id)) {
        return;
      }
      const stored = conversation.get(message.id);
      if (id.startsWith("quick:")) {
        suggest(app, id.slice(6));
      } else if (id.startsWith("choice:")) {
        app.assistant.choices[Number(id.slice(7))]?.run();
      } else if (id.startsWith("follow:")) {
        askFollowUp(app, Number(id.slice(7)));
      } else if (id === "retry") {
        conversation.retry(message.id);
      } else if (stored && id.startsWith("rate:")) {
        rate(stored, id);
      }
    },
    onAttachments: (attachments) => say(app, { attachments, text: "" }),
    onField(message, value) {
      if (!promise?.onField(value)) {
        answerForm(message.id, value);
      }
    },
    onText(text) {
      // While an exchange waits for its frame, agents get later texts after it.
      if (promise) {
        conversation.send(textContent(text));
      } else {
        say(app, textContent(text));
      }
    },
    onTyping: conversation.typed,
    get placeholder() {
      if (app.assistant.locksInput) {
        return;
      }
      return conversation.isEmpty
        ? texts.app("inputInitialPlaceholder")
        : texts.app("inputReplyPlaceholder");
    },
    refresh,
    title: "Chat",
  };
};
