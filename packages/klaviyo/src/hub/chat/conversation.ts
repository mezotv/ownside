import { every, later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { compact, fieldsOf, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { snakeCase } from "../client.js";
import type { Hub } from "../context.js";
import { quietly } from "../quietly.js";
import { stored } from "../session.js";
import { BrowserTools, listBrowserTools } from "./browser-tools.js";
import { agentName, isOwn, readMessage } from "./message.js";
import type { Attachment, Message } from "./message.js";
import { openSocket } from "./socket.js";
import { Topic } from "./topic.js";

const messageTime = 5000;
const ticketTime = 10_000;
const typingTime = 3000;
const typingPause = 2000;
const toolTime = 10_000;
const endTime = 300_000;
const waitingTime = 600_000;
const mostContexts = 50;
const longestName = 255;
const source = "Customer Hub";
const scriptSource = "customer_hub_api";

export interface Draft {
  attachments?: Attachment[];
  content: string;
  /** What the message belongs to, such as a question of the store. */
  context?: Fields;
  /** The place of the question in the list that started the chat. */
  position?: number;
}
export interface Starter {
  followUps: string[];
  position: number;
  /** Which part of the page offered it. */
  source: string;
  text: string;
}

/** The chat of the visitor with the store, whether or not it shows at the moment. */
export class Conversation {
  readonly changes = new Topic();
  hasLooked = false;
  hasMessages = false;
  isBusy = false;
  isTyping = false;
  /** What the agent does at the moment, in the words of the service. */
  loadingText: string | undefined;
  messages: Message[] = [];
  /** A question that leads to more precise ones. */
  starter: Starter | undefined;
  /** Answers of the agent while it writes them. */
  readonly streams = new Map<string, string>();
  ticket: Fields | undefined;
  /** The greeting that the visitor saw. A new conversation tells the service about it. */
  welcome: string | undefined;
  private contexts: Fields[] = [];
  private readonly hub: Hub;
  private lastTyping = -Infinity;
  /** The news that the service already knows the visitor saw. */
  private marked = "";
  private pendingMessages: Promise<void> | undefined;
  private pendingTicket: Promise<void> | undefined;
  private stopTyping: (() => void) | undefined;
  private thinkingSince: number | undefined;
  private readonly tools: BrowserTools;
  private viewers = 0;

  constructor(hub: Hub) {
    this.hub = hub;
    this.tools = new BrowserTools(hub);
  }

  /** Keep looking for news of a conversation that the visitor has open. */
  start() {
    const { session, settings, signal } = this.hub;
    if (settings.chatIsHidden) {
      return;
    }
    if (session.ticket) {
      void this.readTicket();
    }
    every(signal, ticketTime, () => {
      if (!this.isClosed && session.ticket) {
        void this.readTicket();
      }
    });
    every(signal, messageTime, () => {
      if (this.viewers > 0 && this.ticketId && !this.isClosed) {
        void this.readMessages();
      }
    });
  }

  get ticketId() {
    return idOf(this.ticket?.id) || undefined;
  }
  get state() {
    return textOf(this.ticket?.state);
  }
  get isOpen() {
    return this.ticket?.status === "open";
  }
  get isClosed() {
    return this.ticket?.status === "archived";
  }
  get isLoading() {
    return !this.hasLooked || Boolean(this.ticketId && !this.hasMessages);
  }
  /** Whether the browser knows a conversation that did not arrive yet. */
  get isFinding() {
    return !this.hasLooked && Boolean(this.hub.session.ticket);
  }
  get newest() {
    return this.messages[0];
  }
  get hasNews() {
    return this.ticket !== undefined && this.ticket.readByCustomer === false;
  }
  /** Whether the agent of the store works on an answer. */
  get isThinking() {
    const { newest, state } = this;
    return (
      this.isOpen &&
      ((state === "ai_chat" && isOwn(newest)) ||
        (state === "identification_for_ai" && newest?.kind === "authenticated"))
    );
  }
  get agent() {
    return agentName(this.hub.settings.section("aiAgentSettings"));
  }
  get canChat() {
    const { session, settings } = this.hub;
    return settings.canChat(session.standing);
  }

  /** How reports call a visitor by what is known. */
  get userType() {
    const { standing } = this.hub.session;
    if (standing === "member") {
      return "Authenticated";
    }
    return standing === "recognized" ? "Identified" : "Anonymous";
  }

  private get path() {
    return `tickets/${encodeURIComponent(this.ticketId ?? "")}`;
  }

  private ask(path: string, call: { body?: Fields; method?: "POST" | "PUT" }) {
    return this.hub.client.askAsVisitor(path, { ...call, service: "chat" });
  }

  /** Read the conversation that the browser knows, or find one that is still open. */
  readTicket() {
    const find = async () => {
      try {
        return await this.findTicket();
      } finally {
        this.pendingTicket = undefined;
      }
    };
    this.pendingTicket ??= find();
    return this.pendingTicket;
  }

  private async findTicket() {
    const { client, session } = this.hub;
    const known = session.ticket;
    const query = known
      ? new URLSearchParams({ ids: known })
      : new URLSearchParams([
          ["statuses", "open"],
          ["statuses", "snoozed"],
        ]);
    try {
      const reply = fieldsOf(
        await client.askAsVisitor(`tickets?${query}`, { service: "chat" })
      );
      const [found] = listOf(reply.data).map(fieldsOf);
      if (session.ticket === known) {
        this.take(found);
      }
    } catch {
      // The next look can work.
    }
    this.hasLooked = true;
    if (this.ticketId && !this.hasMessages) {
      await this.readMessages();
    }
    this.changes.tell();
  }

  private take(ticket: Fields | undefined) {
    const { session } = this.hub;
    this.ticket = ticket?.id ? ticket : undefined;
    if (this.ticketId) {
      session.write(stored.ticket, this.ticketId);
    }
    if (this.isClosed && !session.read(stored.ticketEnd)) {
      this.expire();
    }
    this.changes.tell();
  }

  /** The browser forgets a conversation some minutes after its end. */
  private expire() {
    this.hub.session.write(
      stored.ticketEnd,
      new Date(Date.now() + endTime).toISOString()
    );
  }

  readMessages() {
    const find = async () => {
      try {
        return await this.findMessages();
      } finally {
        this.pendingMessages = undefined;
      }
    };
    this.pendingMessages ??= find();
    return this.pendingMessages;
  }

  private async findMessages() {
    const { ticketId } = this;
    if (!ticketId) {
      return;
    }
    try {
      const reply = await this.ask(`${this.path}/messages`, {});
      if (ticketId === this.ticketId) {
        this.messages = listOf(reply).map(readMessage);
      }
    } catch {
      // The next look can work.
    }
    this.hasMessages = true;
    this.changes.tell();
  }

  /** The visitor looks at the conversation until the signal ends. */
  view(signal: AbortSignal) {
    this.viewers += 1;
    signal.addEventListener(
      "abort",
      () => {
        this.viewers -= 1;
      },
      { once: true }
    );
    void this.readTicket();
    this.listen(signal);
    every(signal, 1000, () => this.lookForTools());
    const markRead = () => {
      const news = this.hasNews
        ? `${this.ticketId ?? ""} ${idOf(fieldsOf(this.ticket?.lastMessage).id)}`
        : "";
      if (news && news !== this.marked) {
        this.marked = news;
        void this.markRead();
      }
    };
    this.changes.listen(signal, markRead);
    markRead();
  }

  private async markRead() {
    await this.ask(`${this.path}/read`, { method: "PUT" }).catch(
      (): Value => undefined
    );
    await this.readTicket();
  }

  /** An agent that thinks for long can wait for the browser to do something. */
  private lookForTools() {
    if (!this.isThinking || !this.ticketId) {
      this.thinkingSince = undefined;
      return;
    }
    const now = performance.now();
    this.thinkingSince ??= now;
    if (now - this.thinkingSince >= toolTime) {
      this.thinkingSince = now;
      void quietly(this.tools.next(this.ticketId));
    }
  }

  private listen(signal: AbortSignal) {
    const calm = () => {
      this.stopTyping?.();
      this.isTyping = false;
      this.loadingText = undefined;
      this.changes.tell();
    };
    openSocket(this.hub, signal, {
      onEnd: calm,
      onMessage: (type, message, raw) => {
        if (!this.ticketId || idOf(message.ticketId) !== this.ticketId) {
          return;
        }
        this.hear(signal, type, message, raw);
      },
    });
  }

  private hear(
    signal: AbortSignal,
    type: string,
    message: Fields,
    raw: Fields
  ) {
    const { ticketId = "" } = this;
    switch (type) {
      case "chat.message": {
        this.isTyping = false;
        this.loadingText = undefined;
        this.track("Received Web Chat Message", {
          "Message ID": message.messageId,
          "Sender Type": "agent",
        });
        void this.readMessages();
        break;
      }
      case "chat.ai_message": {
        this.streams.set(
          idOf(message.aiMessageId),
          textOf(message.messageChunk) ?? ""
        );
        break;
      }
      case "chat.end": {
        this.expire();
        this.ticket = { ...this.ticket, status: "archived" };
        void this.refresh();
        break;
      }
      case "chat.state_changed": {
        void this.refresh();
        break;
      }
      case "chat.typing": {
        this.isTyping = true;
        this.stopTyping?.();
        this.stopTyping = later(signal, typingTime, () => {
          this.isTyping = false;
          this.loadingText = undefined;
          this.changes.tell();
        });
        break;
      }
      case "chat.ai_loading": {
        this.stopTyping?.();
        this.loadingText = textOf(message.text) ?? "";
        break;
      }
      case "chat.ai_browser_tool": {
        void quietly(
          this.tools.handle(ticketId, fieldsOf(raw.browser_tool_call))
        );
        break;
      }
      case "chat.ai_browser_action": {
        this.tools.act(fieldsOf(raw.browser_action));
        break;
      }
      default: {
        return;
      }
    }
    this.changes.tell();
  }

  private refresh() {
    return Promise.all([this.readTicket(), this.readMessages()]);
  }

  private track(name: string, properties: Fields) {
    const { reporter, tracker } = this.hub;
    const { clientId } = tracker.identity;
    reporter.track(
      name,
      compact({
        "Client ID": clientId,
        "Conversation ID": this.ticketId,
        "Web Chat Source": source,
        "Web Chat User Type": this.userType,
        ...properties,
      })
    );
  }

  /** Keep what a script of the page says about the visitor for the next message. */
  addContext(context: Fields) {
    this.contexts = [...this.contexts, context].slice(-mostContexts);
  }

  // oxlint-disable-next-line class-methods-use-this -- It belongs to the messages that this sends.
  private async contextOf({ context = {}, position }: Partial<Draft> = {}) {
    const tools = await listBrowserTools();
    const { href } = location;
    return {
      ...fieldsOf(
        snakeCase(
          compact({
            origin: { title: document.title, url: href.replace(/#.*$/u, "") },
            ...context,
            conversationStarterPosition: position,
          })
        )
      ),
      ...(tools.length > 0 && { browser_tools: tools }),
    };
  }

  /** Show the message at once, and take it back when the service refuses it. */
  private async deliver({ content }: Draft, work: () => Promise<Value>) {
    const own: Message = {
      attachments: [],
      components: {},
      content,
      context: {},
      id: -Date.now(),
      isRich: false,
      kind: "text",
      robot: undefined,
      sender: this.hub.session.token ? "customer" : "anonymous",
      speaker: undefined,
    };
    this.isBusy = true;
    this.messages = [own, ...this.messages];
    this.streams.clear();
    this.changes.tell();
    try {
      return await work();
    } catch {
      this.messages = this.messages.filter((message) => message !== own);
      this.hub.toast(this.hub.say("customerHub.chat.errorMessage"), {
        icon: "bad",
      });
    } finally {
      this.isBusy = false;
      this.changes.tell();
    }
  }

  async send(draft: Draft) {
    if (this.isBusy) {
      return false;
    }
    const { attachments = [], content } = draft;
    const { contexts, ticketId } = this;
    this.starter = undefined;
    const isNew = !ticketId;
    if (!isNew) {
      this.track("Sent Web Chat Message", {
        "Message ID": fieldsOf(this.ticket?.lastMessage).id,
      });
    }
    const reply = await this.deliver(draft, async () => {
      const events = [
        ...(isNew && this.welcome
          ? [{ content: this.welcome, type: "welcome-message" }]
          : []),
        ...contexts,
      ];
      const body = {
        ...fieldsOf(
          snakeCase(
            compact({
              attachmentIds:
                attachments.length > 0
                  ? attachments.map(({ id }) => id)
                  : undefined,
              content,
              externalEvents: events.length > 0 ? events : undefined,
            })
          )
        ),
        context: await this.contextOf(draft),
      };
      return isNew
        ? this.create(body)
        : this.ask(`${this.path}/messages`, { body, method: "POST" });
    });
    if (reply === undefined) {
      return false;
    }
    this.contexts = this.contexts.filter(
      (context) => !contexts.includes(context)
    );
    if (isNew) {
      this.begin(fieldsOf(reply), draft);
    }
    return true;
  }

  /** Send a message of a script, now or as soon as the visitor may write. */
  async say(text: string) {
    const { session } = this.hub;
    if (this.canChat && session.ticket && !this.ticketId) {
      await this.readTicket();
    }
    if (this.hub.signal.aborted) {
      return;
    }
    if (this.canChat && !this.isBusy && !this.isThinking) {
      await this.send({ content: text, context: { source: scriptSource } });
      return;
    }
    session.write(stored.message, text);
    session.write(
      stored.messageEnd,
      new Date(Date.now() + waitingTime).toISOString()
    );
  }

  /** Send what waited for the conversation or for a login. */
  sendWaiting() {
    const { session } = this.hub;
    const text = session.read(stored.message);
    if (
      !text ||
      !this.canChat ||
      this.isLoading ||
      this.isBusy ||
      this.isThinking
    ) {
      return;
    }
    const end = Date.parse(session.read(stored.messageEnd) ?? "");
    session.write(stored.message, null);
    session.write(stored.messageEnd, null);
    if (end > Date.now()) {
      void this.send({ content: text, context: { source: scriptSource } });
    }
  }

  /** Ask more precisely before the conversation starts. */
  choose(starter: Starter) {
    this.starter = starter;
    this.changes.tell();
  }

  private create(body: Fields) {
    const { client, session } = this.hub;
    const call = { body, method: "POST", service: "chat" } as const;
    return session.standing === "recognized"
      ? client.askAsRecognized("tickets", call)
      : client.askAsVisitor("tickets", call);
  }

  private begin(ticket: Fields, { content, context, position }: Draft) {
    this.take(ticket);
    void this.readMessages();
    const { reporter, settings, tracker } = this.hub;
    const isStarter = position !== undefined;
    const name = content.slice(0, longestName);
    this.track("Started Web Chat Conversation", {
      "Conversation Source":
        this.state === "ai_chat" && settings.isPersonal
          ? "AI_AGENT"
          : undefined,
      "Conversation Starter Position": position,
      channel: "web_chat",
      entry_point_type: isStarter ? "conversation_starter" : "manual",
      ...(isStarter && { entry_point_id: name, entry_point_name: name }),
    });
    reporter.measure(
      "kservice-webchat",
      "conversationStarted",
      compact({
        client_id: tracker.identity.clientId,
        conversation_id: this.ticketId,
        conversation_origin: context?.source,
        conversation_starter_position: position,
        conversation_starter_text: isStarter ? content : undefined,
        web_chat_source: source,
        web_chat_user_type: this.userType,
      })
    );
    this.track("Sent Web Chat Message", {
      "Message ID": fieldsOf(this.ticket?.lastMessage).id,
    });
  }

  /** Answer a question of the service with an email address. */
  async sendEmail(email: string) {
    await this.deliver({ content: email }, async () =>
      this.ask(`${this.path}/email_identification`, {
        body: { context: await this.contextOf(), email },
        method: "POST",
      })
    );
    await this.refresh();
  }

  /** Answer a question of the service with a button. */
  async answer(isYes: boolean, message: string) {
    if (isYes && this.state === "prompt_to_handoff") {
      this.track("Web Chat Conversation Escalated", {});
    }
    await this.deliver({ content: message }, async () =>
      this.ask(`${this.path}/yes-no-response`, {
        body: { context: await this.contextOf(), message, yes: isYes },
        method: "POST",
      })
    );
    await this.refresh();
  }

  /** Tell the service that the visitor writes, at most every two seconds. */
  noteTyping() {
    const now = performance.now();
    if (
      this.ticketId &&
      !this.isClosed &&
      ["normal", "office_hours"].includes(this.state ?? "") &&
      now - this.lastTyping >= typingPause
    ) {
      this.lastTyping = now;
      void quietly(this.ask(`${this.path}/typing`, { method: "POST" }));
    }
  }

  async upload(file: File): Promise<Attachment> {
    const body = new FormData();
    body.append("file", file);
    const { contentType, fileName, id, url } = fieldsOf(
      await this.hub.client.askAsVisitor("attachments", {
        body,
        method: "POST",
        service: "chat",
      })
    );
    return {
      id: idOf(id),
      name: textOf(fileName) ?? file.name,
      type: textOf(contentType) ?? file.type,
      url: textOf(url) ?? "",
    };
  }

  /** The visitor is done. */
  async close() {
    await this.ask(`${this.path}/close`, { method: "POST" });
    this.ticket = { ...this.ticket, status: "archived" };
    this.expire();
    this.changes.tell();
    await this.readMessages();
  }

  /** Forget the conversation, so that the next message starts another one. */
  drop() {
    this.hub.session.dropTicket();
    this.forget();
  }

  /** Somebody else uses the hub. */
  restart() {
    this.hasLooked = false;
    this.forget();
  }

  private forget() {
    this.hasMessages = false;
    this.messages = [];
    this.starter = undefined;
    this.streams.clear();
    this.ticket = undefined;
    this.changes.tell();
  }
}
