import { every } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { nestedController } from "../../forms/scope.js";
import type { Hub, PageContext } from "../context.js";
import { splitMarks } from "../message.js";
import { box, button, hidden, link, paragraph, spinner } from "../parts.js";
import { divider, drawMessage, drawRich } from "./bubbles.js";
import type { Conversation, Starter } from "./conversation.js";
import {
  agentName,
  isOwn,
  isShown,
  plainText,
  senderName,
  speakerOf,
} from "./message.js";
import type { Message } from "./message.js";
import { drawOffers, followLink } from "./offers.js";
import {
  drawChoices,
  drawEmailForm,
  drawGreeting,
  drawHelp,
  drawKnownEmail,
  drawLogin,
  drawPrompt,
} from "./prompts.js";
import { readStarters, welcomeText } from "./starters.js";
import { buildSurvey } from "./survey.js";

const phraseTime = 3000;
/** How far from the end the visitor can be and still follow the conversation. */
const slack = 40;

/** One entry of the list. It is drawn again only when its state changes. */
interface Item {
  draw: (signal: AbortSignal) => Child[];
  key: string;
  state?: string;
}
interface Drawn {
  controller: AbortController;
  node: HTMLElement;
  state: string;
}

const drawNote = ({ say, settings }: Hub) => {
  const target = settings.text("general", "privacyPolicyLink");
  const text = say(
    target
      ? "customerHub.tos.privacyPolicy.withLink_P4nWz"
      : "customerHub.tos.privacyPolicy.withoutLink_H8cJe"
  );
  return paragraph(
    "tiny",
    target
      ? splitMarks(text).map(({ content, name }) =>
          name ? link(target, content) : content
        )
      : text,
    { className: "k-secondary k-center k-chat-note" }
  );
};

/** Says how the conversation ended. */
const closingText = ({ say, settings }: Hub, message: Message) => {
  const { context, robot, sender, speaker } = message;
  if (robot === "automation") {
    return say("customerHub.chat.closedBy.autoclose");
  }
  const name =
    robot === "ai_agent"
      ? agentName(settings.section("aiAgentSettings"))
      : speaker;
  if (fieldsOf(context.aiMetadata).isDeliveredToThirdParty === true) {
    return say("customerHub.chat.closedBy.emailHandoff_k7R2m", { name });
  }
  if (name) {
    return say("customerHub.chat.closedBy.senderName_f3L8p", { name });
  }
  if (isOwn(message)) {
    return say("customerHub.chat.closedBy.customerFallback_q3M8x");
  }
  return say(
    sender === "agent"
      ? "customerHub.chat.closedBy.agentFallback_w7K2n"
      : "customerHub.chat.closedBy.automaticFallback_j5P9v"
  );
};

const action = (text: string, onClick: () => void) =>
  button(text, { onClick, size: "small", variant: "secondary" });

const drawClosing = (
  { hub, signal }: PageContext,
  conversation: Conversation,
  message: Message
) => {
  const { say, session, settings } = hub;
  const isElsewhere =
    fieldsOf(message.context.aiMetadata).isDeliveredToThirdParty === true;
  const hasSurvey =
    conversation.state !== "third_party_handoff" &&
    conversation.messages.some(({ kind }) => kind === "csat_survey");
  const leaves = !settings.isChatOnly(session.standing);
  const hasHistory =
    settings.can(session.standing === "guest" ? "guestHistory" : "history") &&
    settings.isPersonal;
  return [
    box(
      "k-row k-chat-end",
      element("span", {}),
      element("p", {}, closingText(hub, message)),
      element("span", {})
    ),
    hasSurvey ? buildSurvey(hub, conversation, signal) : undefined,
    box(
      "k-answers",
      isElsewhere
        ? undefined
        : action(say("customerHub.chat.actions.chat"), () =>
            conversation.drop()
          ),
      leaves
        ? action(say("customerHub.chat.actions.home"), () => hub.go("/"))
        : undefined,
      leaves && hasHistory
        ? action(say("customerHub.chat.actions.recent"), () =>
            hub.go("/recently-viewed")
          )
        : undefined
    ),
  ];
};

const phrasesOf = (source: ReturnType<typeof fieldsOf>) =>
  listOf(fieldsOf(source.webChat).thinkingPhrases);

/** What the agent does, or phrases of the merchant that take turns. */
const buildThinking = (
  { say, settings }: Hub,
  conversation: Conversation,
  signal: AbortSignal
) => {
  const status = conversation.loadingText || say("customerHub.chat.thinking");
  const own = phrasesOf(settings.data);
  const translated = phrasesOf(settings.localized);
  const phrases = (translated.length === own.length ? translated : own)
    .map((phrase) => textOf(fieldsOf(phrase).text)?.trim() ?? "")
    .filter(Boolean)
    .map((text) => `${text.replace(/[.…]+$/u, "")}...`);
  const isAdded = settings.section("webChat").thinkingPhrasesMode === "add";
  const texts =
    isAdded || phrases.length === 0 ? [status, ...phrases] : phrases;
  const words = element("span", { class: "k-shimmer" }, texts[0] ?? status);
  let at = 0;
  if (
    texts.length > 1 &&
    !matchMedia("(prefers-reduced-motion:reduce)").matches
  ) {
    every(signal, phraseTime, () => {
      at = (at + 1) % texts.length;
      words.textContent = texts[at] ?? status;
    });
  }
  return box("k-message k-plain k-thinking", words);
};

const kindOf = ({ kind }: Message) => {
  if (kind === "soft_handoff_prompt" || kind === "yes_no_prompt") {
    return "handoff";
  }
  return kind === "authentication" || kind === "email_identification"
    ? "login"
    : kind;
};

/** The entries of a conversation, the oldest first. */
class Entries {
  private readonly context: PageContext;
  private readonly conversation: Conversation;

  constructor(context: PageContext, conversation: Conversation) {
    this.context = context;
    this.conversation = conversation;
  }

  private get greeting(): Message | undefined {
    const { hub } = this.context;
    const content = welcomeText(hub);
    return content
      ? {
          attachments: [],
          components: {},
          content,
          context: {},
          id: -1,
          isRich: false,
          kind: "welcome_message",
          robot: hub.settings.hasAgent ? "ai_agent" : undefined,
          sender: "robot",
          speaker: undefined,
        }
      : undefined;
  }

  private speakerText({ speaker }: Message, kind: string) {
    const { say } = this.context.hub;
    if (kind === "agent") {
      return say("customerHub.chat.speakerDivider.aiAssistant_Rp4Kv", {
        name: this.conversation.agent,
      });
    }
    if (kind === "machine") {
      return say("customerHub.chat.speakerDivider.automatedMessage_Z9cLs");
    }
    return speaker
      ? say("customerHub.chat.speakerDivider.agentJoined_R4tWm", {
          name: speaker,
        })
      : say("customerHub.chat.speakerDivider.agentJoinedFallback_H7nQx");
  }

  private drawEntry(
    message: Message,
    {
      hidesLabel,
      isLast,
      isNewestCart,
      signal,
    }: {
      hidesLabel: boolean;
      isLast: boolean;
      isNewestCart: boolean;
      signal: AbortSignal;
    }
  ): Child[] {
    const { context, conversation } = this;
    const { hub } = context;
    const { isOpen, state } = conversation;
    const own = { ...context, signal };
    if (isShown(message)) {
      const place = { conversation, hub, isNewestCart, message, signal };
      return [
        ...drawMessage(message, (anchor) => followLink(place, anchor)),
        ...drawOffers(place),
      ];
    }
    switch (message.kind) {
      case "authenticated": {
        return [drawGreeting(context)];
      }
      case "authentication": {
        return isOpen && isLast ? [drawLogin(own, state)] : [];
      }
      case "email_identification": {
        return isOpen &&
          isLast &&
          (state === "identification" ||
            state === "third_party_identification_for_handoff")
          ? [drawEmailForm(own, conversation, hidesLabel)]
          : [];
      }
      case "inbox_get_help": {
        return [drawHelp(context, message)];
      }
      case "soft_handoff_prompt":
      case "yes_no_prompt": {
        return isOpen && isLast
          ? [drawPrompt(own, conversation, message.kind)]
          : [];
      }
      default: {
        return [];
      }
    }
  }

  private listMessages(messages: Message[]): Item[] {
    const { hub } = this.context;
    const { isOpen, newest, state } = this.conversation;
    const waits = !isOwn(newest);
    const known = new Set(hub.settings.hasAgent ? ["agent"] : []);
    const newestCart = messages.findLast(({ components }) =>
      Boolean(components.cartCard)
    );
    return messages.flatMap((message, index) => {
      const before = messages[index - 1];
      const speaker = speakerOf(message);
      const items: Item[] = [];
      if (speaker && isShown(message) && !known.has(speaker)) {
        known.add(speaker);
        items.push({
          draw: () => [divider(this.speakerText(message, speaker))],
          key: `speaker ${speaker}`,
        });
      }
      if (
        message.kind === "text" &&
        isOwn(message) &&
        before?.kind === "email_identification"
      ) {
        items.push({
          draw: () => [drawKnownEmail(this.context, message.content)],
          key: `message ${message.id}`,
        });
        return items;
      }
      const isLast =
        waits &&
        !messages
          .slice(index + 1)
          .some((other) => kindOf(other) === kindOf(message));
      const isNewestCart = message === newestCart;
      const hidesLabel =
        before !== undefined &&
        before.kind !== "welcome_message" &&
        speakerOf(before) === "agent";
      items.push({
        draw: (signal) =>
          this.drawEntry(message, {
            hidesLabel,
            isLast,
            isNewestCart,
            signal,
          }),
        key: `message ${message.id}`,
        state: JSON.stringify([
          message,
          isLast && !isShown(message),
          isNewestCart,
          isShown(message) ? undefined : [isOpen, state],
        ]),
      });
      return items;
    });
  }

  private listActivity(): Item[] {
    const { context, conversation } = this;
    const { hub } = context;
    const { isThinking, isTyping, loadingText, newest, streams } = conversation;
    const isRobot = newest?.sender === "robot";
    const items: Item[] = [];
    if (isTyping) {
      items.push({
        draw: () => [
          box(
            "k-message k-other k-typing",
            ...Array.from({ length: 3 }, () => element("span", {}))
          ),
        ],
        key: "typing",
      });
    }
    if (!isRobot) {
      for (const [id, text] of streams) {
        const content = text.replaceAll(/[^\S\n]+/gu, " ").trim();
        items.push({
          draw: () => [box("k-message k-plain", drawRich(content))],
          key: `stream ${id}`,
          state: content,
        });
      }
    }
    if (
      isThinking &&
      !isTyping &&
      (streams.size === 0 || loadingText !== undefined)
    ) {
      items.push({
        draw: (signal) => [buildThinking(hub, conversation, signal)],
        key: "thinking",
        state: loadingText ?? "",
      });
    }
    return items;
  }

  private listStarters(): Item[] {
    const { conversation } = this;
    const { hub } = this.context;
    const { isClosed, newest, starter, state } = conversation;
    const starters = readStarters(hub);
    if (
      isClosed ||
      isOwn(newest) ||
      conversation.isBusy ||
      conversation.isThinking ||
      conversation.isTyping ||
      (state !== undefined && state !== "faq")
    ) {
      return [];
    }
    const send = (text: string, { position, source }: Starter) => {
      void conversation.send({ content: text, context: { source }, position });
    };
    if (starter) {
      return [
        {
          draw: () => [
            box("k-message k-own", starter.text),
            drawChoices(starter.followUps, (text) => send(text, starter)),
          ],
          key: "starters",
          state: starter.text,
        },
      ];
    }
    const source = "chat_conversation_starter";
    return starters.length === 0
      ? []
      : [
          {
            draw: () => [
              drawChoices(
                starters.map(({ text }) => text),
                (text, index) => {
                  const found = starters[index];
                  if (!found) {
                    return;
                  }
                  const chosen = { ...found, source };
                  if (chosen.followUps.length > 0) {
                    conversation.choose(chosen);
                  } else {
                    send(text, chosen);
                  }
                }
              ),
            ],
            key: "starters",
          },
        ];
  }

  list(): Item[] {
    const { context, conversation } = this;
    const { hub } = context;
    const { isClosed, isLoading, isOpen } = conversation;
    const messages = conversation.messages.toReversed();
    const isWaiting = isLoading && messages.length === 0;
    if (isWaiting) {
      return [];
    }
    const { greeting } = this;
    conversation.welcome = greeting?.content;
    const hasSpoken = messages.some(
      (message) => isOwn(message) && message.id > 0 && !message.context.faq
    );
    const closing = conversation.messages.find(
      ({ kind }) => kind === "conversation_closed"
    );
    const isAsked =
      isOpen &&
      conversation.messages.find(({ kind }) => kind !== "csat_response")
        ?.kind === "csat_survey";
    return [
      ...(hasSpoken ? [] : [{ draw: () => [drawNote(hub)], key: "note" }]),
      ...(hub.settings.hasAgent
        ? [
            {
              draw: () => [
                divider(
                  hub.say("customerHub.chat.speakerDivider.aiAssistant_Rp4Kv", {
                    name: conversation.agent,
                  })
                ),
              ],
              key: "agent",
            },
          ]
        : []),
      ...this.listMessages(greeting ? [greeting, ...messages] : messages),
      ...(isAsked
        ? [
            {
              draw: (signal: AbortSignal) => [
                buildSurvey(hub, conversation, signal),
              ],
              key: "survey",
            },
          ]
        : []),
      ...this.listActivity(),
      ...this.listStarters(),
      ...(closing && isClosed
        ? [
            {
              draw: (signal: AbortSignal) =>
                drawClosing({ ...context, signal }, conversation, closing),
              key: "end",
              state: JSON.stringify(closing),
            },
          ]
        : []),
    ];
  }
}

/** Tell screen readers what came after the conversation was opened. */
const buildAnnouncer = ({ hub }: PageContext, conversation: Conversation) => {
  const node = hidden("");
  node.setAttribute("role", "status");
  let last: number | undefined;
  return {
    node,
    update() {
      const { messages } = conversation;
      if (messages.length === 0) {
        return;
      }
      const reply = messages.find(
        (message) => isShown(message) && !isOwn(message)
      );
      const id = reply?.id ?? 0;
      if (last !== undefined && reply && id !== last) {
        node.textContent = hub.say(
          "customerHub.aria.announcement.newReplyFrom_Qm7Tz",
          {
            message: plainText(reply),
            sender: senderName(reply, conversation.agent, hub.say),
          }
        );
      }
      last = id;
    },
  };
};

/** The conversation, which stays at its end while the visitor does not scroll up. */
export const buildLog = (
  context: PageContext,
  conversation: Conversation
): HTMLElement => {
  const { hub, signal } = context;
  const { say } = hub;
  const entries = new Entries(context, conversation);
  const announcer = buildAnnouncer(context, conversation);
  const drawn = new Map<string, Drawn>();
  const list = element("div", {
    "aria-label": say("customerHub.aria.label.chatConversation"),
    "aria-live": "off",
    class: "k-log",
    role: "log",
  });
  const scroller = box("k-log-scroll", list);
  const loading = box("k-cover-all", spinner());
  let follows = true;
  let lastTop = 0;
  let count = 0;
  const toEnd = () => {
    scroller.scrollTop = scroller.scrollHeight;
    follows = true;
    // oxlint-disable-next-line no-use-before-define -- It runs after the setup.
    fresh.hidden = true;
  };
  const fresh = button(say("customerHub.chat.newMessagesButton_b7K3n"), {
    className: "k-fresh",
    icon: "down",
    onClick: toEnd,
    size: "small",
    variant: "secondary",
  });
  fresh.hidden = true;
  scroller.addEventListener("scroll", () => {
    const { clientHeight, scrollHeight, scrollTop } = scroller;
    if (scrollTop < lastTop) {
      follows = false;
    }
    lastTop = scrollTop;
    if (scrollHeight - scrollTop - clientHeight < slack) {
      follows = true;
      fresh.hidden = true;
    }
  });
  const observer = new ResizeObserver(() => {
    if (follows) {
      toEnd();
    }
  });
  observer.observe(scroller);
  observer.observe(list);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });

  const put = (items: Item[]) => {
    const keys = new Set(items.map(({ key }) => key));
    for (const [key, { controller, node }] of drawn) {
      if (!keys.has(key)) {
        controller.abort();
        node.remove();
        drawn.delete(key);
      }
    }
    for (const [index, { draw, key, state = "" }] of items.entries()) {
      let entry = drawn.get(key);
      if (!entry || entry.state !== state) {
        entry?.controller.abort();
        const controller = nestedController(signal);
        const node = entry?.node ?? box("k-contents");
        node.replaceChildren(
          ...draw(controller.signal).filter(
            (child) => child !== null && child !== undefined
          )
        );
        entry = { controller, node, state };
        drawn.set(key, entry);
      }
      const { node } = entry;
      if (list.children[index] !== node) {
        // oxlint-disable-next-line unicorn/prefer-modern-dom-apis -- The place can be the end of the list.
        list.insertBefore(node, list.children[index] ?? null);
      }
    }
  };
  const update = () => {
    put(entries.list());
    const { messages } = conversation;
    loading.hidden = !conversation.isLoading || messages.length > 0;
    const isMore = messages.length > count;
    count = messages.length;
    if (follows || (isMore && isOwn(messages[0]))) {
      toEnd();
    } else if (isMore) {
      fresh.hidden = false;
    }
    announcer.update();
  };
  conversation.changes.listen(signal, update);
  update();
  return box("k-log-box", scroller, announcer.node, loading, fresh);
};
