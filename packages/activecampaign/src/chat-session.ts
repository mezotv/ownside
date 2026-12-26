import { readStorage, writeStorage } from "@ownside/core/storage";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { readAvailability } from "./availability.js";
import { createChatApi } from "./chat-api.js";
import type {
  Answer,
  ChatApi,
  ChatEvent,
  OutgoingMessage,
} from "./chat-api.js";
import { Realtime } from "./realtime.js";
import {
  isRemote,
  readConversation,
  readMessage,
  readResource,
  readResources,
  readSettings,
  readWelcome,
} from "./resources.js";
import type {
  Conversation,
  FormPart,
  Message,
  Part,
  QuestionPart,
  Resource,
  Sender,
  Settings,
  Welcome,
} from "./resources.js";

const tokenArea = "localStorage";
const tokenPrefix = "conv_ws_";
const tokenKey = (visitor: string) => tokenPrefix + visitor;
const hiddenKey = (welcome: string) => `conv-welcome-hidden-${welcome}`;

/** Delete the saved realtime tokens. */
export const forgetChat = () => {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(tokenPrefix)) {
        writeStorage(tokenArea, key, null);
      }
    }
  } catch {
    // Without storage, nothing was saved.
  }
};

interface View {
  render: () => void;
}
interface SessionOptions {
  account: string;
  email: string;
  onEmail: (email: string) => void;
  /** Returns no view when the chat must stay away. */
  onSettings: (
    settings: Settings,
    availability: ReturnType<typeof readAvailability>,
    session: ChatSession
  ) => View | undefined;
  signal: AbortSignal;
  visitorId: string;
}

const compareMessages = (left: Message, right: Message) =>
  left.createdAt - right.createdAt || left.position - right.position;

// An update can leave out text that the page already has.
const mergeParts = (parts: readonly Part[], known: Message | undefined) => {
  const text = known?.parts.find((part) => part.type === "text");
  return parts.map((part) =>
    part.type === "text"
      ? {
          ...part,
          remote: part.remote ?? text?.remote,
          text: part.text ?? text?.text,
        }
      : part
  );
};

/** The state of one chat, and its traffic. */
export class ChatSession {
  readonly #api: ChatApi;
  readonly #avatars = new Map<string, string>();
  readonly #options: SessionOptions;
  #conversation: Conversation | undefined;
  #creating = false;
  #events: ChatEvent[] = [];
  #live = false;
  #loaded = false;
  #loading = false;
  #queue: OutgoingMessage[] = [];
  #realtime: Realtime | undefined;
  #saved = false;
  #token = "";
  #total = 0;
  #typists = new Map<string, string>();
  #view: View | undefined;
  #visitor = "";
  #writing = false;
  isOpen = false;
  messages: Message[] = [];
  offline = false;
  unread = 0;
  welcome: Welcome | undefined;

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#api = createChatApi(options);
  }

  async start() {
    const resource = await this.#attempt(this.#api.settings());
    if (!resource) {
      return;
    }
    const settings = readSettings(resource);
    const availability = readAvailability(settings);
    this.offline = availability.offline;
    this.#view = this.#options.onSettings(settings, availability, this);
    if (this.#view) {
      this.#view.render();
      await Promise.all([this.#identify(), this.#loadWelcome()]);
    }
  }

  // The widget has no error display, so a failed request leaves the state as it was.
  async #attempt<Result>(work: Promise<Result>) {
    try {
      const result = await work;
      return this.#options.signal.aborted ? undefined : result;
    } catch {
      // Callers treat a missing result as a failure.
    }
  }

  #render() {
    if (!this.#options.signal.aborted) {
      this.#view?.render();
    }
  }

  async #loadWelcome() {
    const resource = await this.#attempt(this.#api.welcome());
    if (
      resource &&
      readStorage("sessionStorage", hiddenKey(resource.id)) !== "1"
    ) {
      this.welcome = readWelcome(resource);
      this.#render();
    }
  }

  hideWelcome() {
    if (this.welcome) {
      writeStorage("sessionStorage", hiddenKey(this.welcome.id), "1");
      this.welcome = undefined;
      this.#render();
    }
  }

  async #identify() {
    const visitor = await this.#attempt(this.#api.visitor());
    if (visitor) {
      this.#visitor = visitor.id;
      await Promise.all([this.#loadConversation(), this.#loadToken()]);
    }
  }

  async #loadToken() {
    this.#token = readStorage(tokenArea, tokenKey(this.#visitor)) ?? "";
    if (!this.#token) {
      await this.#attempt(this.#refreshToken());
    }
    this.#connect();
  }

  async #refreshToken() {
    const token = await this.#api.token();
    this.#options.signal.throwIfAborted();
    this.#token = token;
    writeStorage(tokenArea, tokenKey(this.#visitor), token);
    return token;
  }

  async #loadConversation() {
    const api = this.#api;
    try {
      const resource = await api.latestConversation();
      this.#options.signal.throwIfAborted();
      this.#loaded = true;
      if (!resource) {
        if (this.isOpen) {
          await this.#create();
        }
        return;
      }
      this.#conversation = readConversation(resource);
      this.#saved = true;
      this.unread = this.#conversation.unread;
      this.#connect();
      this.#render();
      await this.#loadMessages();
    } catch {
      // Without its conversation, the chat keeps accepting messages in its queue.
    }
  }

  async #create() {
    if (this.#creating || !this.#visitor) {
      return;
    }
    this.#creating = true;
    const id = crypto.randomUUID();
    this.#conversation = { id, unread: 0 };
    this.#connect();
    this.#render();
    const resource = await this.#attempt(
      this.#api.createConversation(id, this.#visitor)
    );
    if (resource) {
      this.#conversation = readConversation(resource);
      this.unread = this.#conversation.unread;
      this.#saved = true;
      this.#reportEvents();
      this.#render();
    }
  }

  #connect() {
    const { account, signal } = this.#options;
    if (this.#realtime || !this.#conversation || !this.#token) {
      return;
    }
    const own = `conv_vs:${account}:${this.#visitor}`;
    const shared = `conv_sh:${account}:${this.#visitor}`;
    const realtime = new Realtime({
      onConnected: () => this.#connected(),
      refreshToken: () => this.#refreshToken(),
      signal,
      token: this.#token,
    });
    this.#realtime = realtime;
    realtime.subscribe(own, "messages.created", (data) => this.#receive(data));
    realtime.subscribe(own, "messages.updated", (data) => this.#receive(data));
    realtime.subscribe(own, "conversations.updated", ({ data }) => {
      const resource = readResource(data);
      if (resource) {
        this.unread = readConversation(resource).unread;
        this.#render();
      }
    });
    for (const state of ["started", "stopped"]) {
      realtime.subscribe(shared, `typing-indicators.${state}`, (data) =>
        this.#setTypist(data, state === "started")
      );
    }
    realtime.enter(own);
  }

  #connected() {
    const again = this.#live;
    this.#live = true;
    this.#reportEvents();
    for (const message of this.#queue.splice(0)) {
      this.#deliver(message);
    }
    if (again) {
      // Fetch what arrived during the interruption.
      this.#loadMessages();
    }
  }

  #setTypist(data: Fields, typing: boolean) {
    const id = textOf(data.id) ?? "";
    if (!id || id === this.#visitor) {
      return;
    }
    if (typing) {
      this.#typists.set(id, textOf(data.name) ?? "");
    } else {
      this.#typists.delete(id);
    }
    this.#render();
  }

  get typists() {
    return [...this.#typists.values()];
  }

  avatar({ id, type }: Sender) {
    return this.#avatars.get(`${type}:${id}`) ?? "";
  }

  #meet(people: readonly Resource[]) {
    for (const { fields, id, type } of people) {
      this.#avatars.set(`${type}:${id}`, textOf(fields.avatarUrl) ?? "");
    }
  }

  #receive(data: Fields) {
    const resource = readResource(data.data);
    if (resource) {
      this.#meet(readResources(data.included));
      this.#total += 1;
      this.#merge([readMessage(resource)]);
    }
  }

  async #loadMessages(offset?: number) {
    const conversation = this.#conversation?.id;
    if (!conversation || this.#loading) {
      return;
    }
    this.#loading = true;
    const page = await this.#attempt(this.#api.messages(conversation, offset));
    this.#loading = false;
    if (page) {
      if (page.total) {
        this.#total = page.total;
      }
      this.#meet(page.people);
      this.#merge(page.messages.map(readMessage));
    }
  }

  /** Load older messages, once the visitor has scrolled to the top. */
  loadOlder() {
    if (this.messages.length < this.#total) {
      this.#loadMessages(this.messages.length);
    }
  }

  #merge(incoming: readonly Message[]) {
    const before = this.messages.length;
    const byId = new Map(this.messages.map((message) => [message.id, message]));
    for (const message of incoming) {
      const parts = mergeParts(message.parts, byId.get(message.id));
      const merged = { ...message, parts };
      byId.set(message.id, merged);
      this.#loadRemote(merged);
    }
    this.messages = [...byId.values()].toSorted(compareMessages);
    if (
      this.isOpen &&
      this.messages.length !== before &&
      this.messages.at(-1)?.sender.type !== "visitors"
    ) {
      this.#markRead();
    }
    this.#render();
  }

  async #loadRemote(message: Message) {
    const [part] = message.parts;
    if (isRemote(part) && part.remote) {
      const text = await this.#attempt(this.#api.remoteText(part.remote));
      if (text !== undefined) {
        this.#replacePart(message.id, { ...part, text });
      }
    }
  }

  #replacePart(message: string, part: Part) {
    this.messages = this.messages.map((entry) =>
      entry.id === message
        ? {
            ...entry,
            parts: entry.parts.map((item) =>
              item.id === part.id ? part : item
            ),
          }
        : entry
    );
    this.#render();
  }

  #markRead() {
    if (this.#conversation) {
      this.unread = 0;
      this.#attempt(this.#api.markRead(this.#conversation.id));
    }
  }

  #addEvent(type: string, attributes: Record<string, string>) {
    this.#events.push({ attributes, id: crypto.randomUUID(), type });
  }

  #reportEvents() {
    if (this.#conversation && this.#saved && this.#live) {
      for (const event of this.#events.splice(0)) {
        this.#attempt(this.#api.report(event, this.#conversation.id));
      }
    }
  }

  open() {
    if (this.isOpen) {
      return;
    }
    this.isOpen = true;
    this.#addEvent("widget", { action: "open" });
    if (this.welcome) {
      this.#addEvent("welcome_message", {
        action: "click",
        id: this.welcome.id,
      });
      this.hideWelcome();
    }
    this.#reportEvents();
    this.#markRead();
    this.#render();
    if (this.#loaded && !this.#conversation) {
      this.#create();
    }
  }

  close() {
    if (this.isOpen) {
      this.isOpen = false;
      this.#markRead();
      this.#render();
    }
  }

  setWriting(writing: boolean) {
    if (writing === this.#writing) {
      return;
    }
    this.#writing = writing;
    if (this.#visitor) {
      this.#realtime?.publish(
        `conv_sh:${this.#options.account}:${this.#visitor}`,
        `typing-indicators.${writing ? "started" : "stopped"}`,
        { id: this.#visitor, type: "visitors" }
      );
    }
  }

  send(text: string) {
    const message: OutgoingMessage = {
      id: crypto.randomUUID(),
      sender: { id: this.#visitor, type: "visitors" },
      text,
    };
    this.#merge([
      {
        createdAt: Date.now(),
        id: message.id,
        parts: [{ id: "", text, type: "text" }],
        position: 0,
        sender: message.sender,
      },
    ]);
    if (this.#conversation) {
      this.#deliver(message);
    } else {
      this.#queue.push(message);
    }
  }

  #deliver(message: OutgoingMessage) {
    const conversation = this.#conversation?.id;
    if (conversation) {
      this.#attempt(this.#api.sendMessage(message, conversation));
    }
  }

  /** The most recent question that still needs an answer. */
  get question(): QuestionPart | undefined {
    return this.messages
      .flatMap(({ parts }) => parts)
      .findLast(
        (part): part is QuestionPart =>
          part.type === "question" && !part.answered
      );
  }

  get acceptsMessages() {
    return !this.messages.some(({ parts }) =>
      parts.some(
        (part) => part.type === "form" && part.hidesComposer && !part.answered
      )
    );
  }

  answer(part: QuestionPart, answer: Answer) {
    this.#attempt(this.#api.answer(part.id, answer));
  }

  async submitForm(message: string, part: FormPart, values: Answer) {
    if (values.email) {
      this.#options.onEmail(values.email);
    }
    const fields = part.fields.map((field) => ({
      ...field,
      response: values[field.id] ?? "",
    }));
    this.#replacePart(message, { ...part, fields, submitting: true });
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const reply = await this.#attempt(
      this.#api.answer(part.id, { timezone: timeZone, ...values })
    );
    if (!reply) {
      this.#replacePart(message, { ...part, fields, submitting: false });
    }
  }
}
