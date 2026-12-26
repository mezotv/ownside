import { quietly } from "@ownside/core/async";

import { ConversationApi } from "./conversation-api.js";
import type { TicketQuery } from "./conversation-api.js";
import {
  readConversationSettings,
  readMessage,
  readTickets,
} from "./conversation-records.js";
import type { ConversationSettings, Ticket } from "./conversation-records.js";
import { ConversationState } from "./conversation-state.js";
import type { VisitorTraits, WidgetState } from "./conversation-state.js";
import { allowsHost } from "./conversation-text.js";
import { mergeThemes, themeCss } from "./conversation-theme.js";
import { ConversationWidget } from "./conversation-widget.js";
import type { ConversationPage } from "./conversation-widget.js";
import type { Host } from "./host.js";
import type { ConversationTheme } from "./options.js";
import { isRecord, listOf, numberOf, recordOf, textOf } from "./values.js";
import type { Properties } from "./values.js";

const openInterval = 5000;
const closedInterval = 15_000;
const slowestInterval = 60_000;
/** Stop asking after this many requests in a row did not reach the server. */
const mostFailures = 3;
const refreshDelay = 1000;
const restoreParameter = "ph_conv_restore";

export interface VisitorLinks {
  isIdentified: () => boolean;
  replay: () => string;
}
interface Start {
  tickets: Ticket[];
  view: ConversationPage;
}
const freshStart: Start = { tickets: [], view: "messages" };

const restoreToken = () =>
  new URLSearchParams(location.search).get(restoreParameter)?.trim() ||
  undefined;
const forgetRestoreToken = () => {
  const url = new URL(location.href);
  if (url.searchParams.has(restoreParameter)) {
    url.searchParams.delete(restoreParameter);
    history.replaceState(
      history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }
};

const personName = (source: Properties) =>
  textOf(source.$name) || textOf(source.name);
const personEmail = (source: Properties) =>
  textOf(source.$email) || textOf(source.email);

/** Keep one visitor's conversations, and the chat that shows them. */
export class ConversationManager {
  readonly #host: Host;
  readonly #links: VisitorLinks;
  readonly #settings: ConversationSettings;
  readonly #state: ConversationState;
  readonly #api: ConversationApi;
  readonly #controller = new AbortController();
  readonly #isAllowed: boolean;
  readonly #stopEvents: () => void;
  #widget: ConversationWidget | undefined;
  #theme: ConversationTheme = {};
  #ticket: string | undefined;
  #tickets: Ticket[] = [];
  #view: ConversationPage | "restore_request" = "messages";
  #widgetState: WidgetState = "closed";
  #wanted: WidgetState | undefined;
  #lastMessage: string | undefined;
  #unread = 0;
  /** Counts changes of the visitor. A reply to an earlier one is dropped. */
  #visitor = 0;
  /** Counts attempts to show the widget. `hide` cancels an earlier one. */
  #showing = 0;
  #isShowing = false;
  #awaitsTickets = false;
  #poll = 0;
  #isPolling = false;
  #failures = 0;
  #refusals = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #attached: ReturnType<typeof setInterval> | undefined;
  readonly #delays = new Set<ReturnType<typeof setTimeout>>();
  #isLoadingMessages = false;
  #isLoadingTickets = false;

  constructor(host: Host, settings: Properties, links: VisitorLinks) {
    this.#host = host;
    this.#links = links;
    this.#settings = readConversationSettings(settings);
    this.#state = new ConversationState(host);
    this.#api = new ConversationApi(
      host,
      this.#settings.token,
      () => this.#state.sessionId
    );
    this.#api.onPolled = (status) => this.#follow(status);
    // Create the ID now, so that `isNew` tells whether this visitor is known.
    void this.#state.sessionId;
    this.#isAllowed = allowsHost(this.#settings.domains);
    window.addEventListener("online", () => this.#resume(), {
      signal: this.#controller.signal,
    });
    this.#stopEvents = host.events.on("captured", ({ event }) => {
      if (event === "$identify") {
        this.#widget?.skipForm();
      }
    });
    this.#begin();
  }

  #begin() {
    if (this.#api.identity) {
      this.#state.ticketId = undefined;
      this.#ready();
      return;
    }
    const token = restoreToken();
    if (!token) {
      this.#ready();
      return;
    }
    forgetRestoreToken();
    const restore = async () => {
      await quietly(this.#restore(token));
      if (!this.#isClosed) {
        this.#ready();
      }
    };
    quietly(restore());
  }
  get #isClosed() {
    return this.#controller.signal.aborted;
  }
  #ready() {
    this.#ticket = this.#state.ticketId;
    const { showsWidget } = this.#settings;
    this.#host.capture("$conversations_loaded", {
      domainAllowed: this.#isAllowed,
      hasExistingTicket: this.#ticket !== undefined,
      widgetEnabled: showsWidget,
    });
    if (showsWidget && this.#isAllowed) {
      this.show();
    } else {
      this.#state.isNew = false;
    }
  }

  /** Details that the page gave PostHog, or that the visitor typed. */
  get #personTraits(): VisitorTraits {
    const { persistence } = this.#host;
    const person = recordOf(persistence.get("$stored_person_properties"));
    const name = personName(person) ?? personName(persistence.props);
    const email = personEmail(person) ?? personEmail(persistence.props);
    return { ...(name && { name }), ...(email && { email }) };
  }
  get #traits() {
    const known = this.#personTraits;
    return known.name || known.email ? known : this.#state.traits;
  }
  get #page() {
    return this.#host.config.disable_capture_url_hashes
      ? location.href.replace(/#.*$/u, "")
      : location.href;
  }

  // Requests that the page can also make.

  async sendMessage(
    text: string,
    traits?: VisitorTraits | null,
    startsNew = false
  ) {
    const ticket = startsNew ? undefined : this.#ticket;
    const known = this.#personTraits;
    const { identity } = this.#api;
    const session = this.#host.session?.check(true).sessionId;
    const replay = this.#links.replay();
    const context = {
      ...(!ticket && { current_url: this.#page }),
      ...(replay && { session_replay_url: replay }),
    };
    const visitor = this.#visitor;
    const reply = await this.#api.send({
      distinct_id: this.#host.distinctId,
      message: text.trim(),
      ticket_id: ticket ?? null,
      traits: {
        email: (traits?.email || known.email) ?? null,
        name: (traits?.name || known.name) ?? null,
      },
      ...(identity
        ? { ...identity, distinct_id: identity.identity_distinct_id }
        : { widget_session_id: this.#state.sessionId }),
      ...(session && { session_id: session }),
      session_context: context,
    });
    this.#host.capture("$conversations_message_sent", {
      isNewTicket: !ticket,
      messageLength: text.length,
      ticketId: reply.ticket_id,
    });
    if (visitor === this.#visitor) {
      const created = textOf(reply.ticket_id);
      if (!ticket && created) {
        this.#ticket = created;
        this.#state.ticketId = created;
      }
      this.#lastMessage = textOf(reply.created_at);
      if (this.#widget) {
        this.#startPolling();
      }
    }
    return reply;
  }
  #select(ticket: string | undefined) {
    if (ticket && ticket !== this.#ticket) {
      this.#ticket = ticket;
      this.#state.ticketId = ticket;
      this.#lastMessage = undefined;
    }
  }
  #choose(ticket: string | undefined) {
    const chosen = ticket || this.#ticket;
    if (!chosen) {
      throw new Error("There is no conversation yet. Pass a ticket ID.");
    }
    this.#select(ticket);
    return chosen;
  }
  async getMessages(ticket?: string, after?: string) {
    return await this.#api.messages(this.#choose(ticket), after);
  }
  async markAsRead(ticket?: string) {
    return await this.#api.markRead(this.#choose(ticket));
  }
  getTickets(query?: TicketQuery) {
    return this.#api.tickets(query);
  }
  async requestRestoreLink(email: string) {
    if (!this.#api.identity) {
      const address = email.trim().toLowerCase();
      if (!address) {
        throw new Error("Email is required");
      }
      await this.#api.requestRestore(address, this.#page);
    }
    return { ok: true };
  }
  async #restore(token: string) {
    try {
      return await this.#exchange(token);
    } catch (error) {
      if (this.#isClosed) {
        throw error;
      }
      return await this.#exchange(token);
    }
  }
  /** Take over the conversations that a restore link names. */
  async #exchange(token: string) {
    const visitor = this.#visitor;
    const reply = await this.#api.restore(token, this.#page);
    if (reply.status !== "success" || this.#isClosed) {
      return reply;
    }
    const session = textOf(reply.widget_session_id);
    if (session) {
      this.#state.sessionId = session;
    }
    if (visitor !== this.#visitor) {
      return reply;
    }
    this.#lastMessage = undefined;
    this.#unread = 0;
    const [ticket] = listOf(reply.migrated_ticket_ids);
    this.#ticket = textOf(ticket);
    this.#state.ticketId = this.#ticket;
    if (this.#ticket) {
      if (this.#widget) {
        this.#startPolling();
      }
      quietly(this.#refreshMessages());
      quietly(this.#refreshTickets());
    }
    return reply;
  }
  async restoreFromToken(token: string): Promise<Properties> {
    if (this.#api.identity) {
      return { status: "success" };
    }
    const given = token.trim();
    if (!given) {
      throw new Error("Restore token is required");
    }
    try {
      return await this.#restore(given);
    } finally {
      forgetRestoreToken();
    }
  }
  async restoreFromUrlToken() {
    const token = this.#api.identity ? undefined : restoreToken();
    return token ? await this.restoreFromToken(token) : null;
  }
  get ticketId() {
    return this.#ticket;
  }
  get sessionId() {
    return this.#state.sessionId;
  }

  // Showing the widget.

  get isVisible() {
    return this.#widget !== undefined;
  }
  show() {
    if (!this.#isAllowed) {
      this.#host.log.warn("The project does not allow the chat on this host.");
    } else if (!this.#widget && !this.#isShowing) {
      this.#isShowing = true;
      quietly(this.#load());
    }
  }
  async #load() {
    const showing = this.#showing;
    const traits = this.#traits;
    const before = this.#state.widget ?? "closed";
    const { tickets, view } = await this.#findStart();
    if (this.#isClosed || showing !== this.#showing) {
      return;
    }
    this.#view = view;
    const saved = this.#state.widget ?? "closed";
    const state = this.#wanted ?? saved;
    this.#wanted = undefined;
    this.#widgetState = state;
    if (state !== saved) {
      this.#state.widget = state;
    }
    if (state !== before) {
      this.#reportState();
    }
    this.#widget = this.#createWidget(state, traits, { tickets, view });
    this.#isShowing = false;
    this.#applyTheme();
    this.#host.capture("$conversations_widget_loaded", {
      hasExistingTicket: this.#ticket !== undefined,
      hasUserTraits: traits !== undefined,
      initialState: state,
      initialView: view,
      ticketCount: tickets.length,
    });
    this.#startPolling();
    this.#attached = setInterval(() => this.#widget?.keepAttached(), 1000);
  }
  #createWidget(
    state: WidgetState,
    traits: VisitorTraits | undefined,
    { tickets, view }: Start
  ) {
    return new ConversationWidget(
      this.#settings,
      {
        onBack: () => quietly(this.#showTickets()),
        onCreate: () => this.#startNew(),
        onIdentify: (given) => {
          this.#state.traits = given;
          this.#host.capture("$conversations_user_identified", {
            hasEmail: Boolean(given.email),
            hasName: Boolean(given.name),
          });
        },
        onRequestRestore: async (email) => {
          await this.requestRestoreLink(email);
          this.#host.capture("$conversations_restore_link_requested", {
            hasEmail: Boolean(email),
          });
        },
        onSelect: (id) => quietly(this.#openTicket(id)),
        onSend: async (text, given) => {
          await this.sendMessage(text, given);
          const timer = setTimeout(() => {
            this.#delays.delete(timer);
            quietly(this.#refreshMessages());
          }, refreshDelay);
          this.#delays.add(timer);
        },
        onState: (next) => this.#changeState(next),
        onView: (next) => {
          this.#view = next;
        },
      },
      {
        hasIdentity: this.#api.identity !== undefined,
        isIdentified: this.#links.isIdentified(),
        showsList: tickets.length > 0,
        state,
        tickets,
        traits,
        view,
      }
    );
  }
  async #findStart(): Promise<Start> {
    const { isNew } = this.#state;
    this.#state.isNew = false;
    if (isNew && !this.#ticket && !this.#api.identity) {
      return freshStart;
    }
    const visitor = this.#visitor;
    try {
      const tickets = readTickets(await this.#api.tickets());
      return visitor === this.#visitor && !this.#isClosed
        ? { tickets, view: this.#chooseView(tickets) }
        : freshStart;
    } catch {
      return freshStart;
    }
  }
  /** Open the only conversation directly, unless it ended. */
  #chooseView(tickets: Ticket[]): ConversationPage {
    this.#tickets = tickets;
    this.#unread = this.#countUnread();
    const [first] = tickets;
    if (!first) {
      return "messages";
    }
    const opens = tickets.length === 1 && first.status !== "resolved";
    this.#ticket = opens ? first.id : undefined;
    if (opens || tickets.length === 1) {
      this.#state.ticketId = this.#ticket;
    }
    return opens ? "messages" : "tickets";
  }
  #countUnread() {
    let total = 0;
    for (const { unread } of this.#tickets) {
      total += unread;
    }
    return total;
  }
  hide() {
    this.#showing += 1;
    this.#isShowing = false;
    this.#wanted = undefined;
    this.#lastMessage = undefined;
    this.#removeWidget();
  }
  #removeWidget() {
    this.#stopPolling();
    clearInterval(this.#attached);
    for (const timer of this.#delays) {
      clearTimeout(timer);
    }
    this.#delays.clear();
    this.#widget?.dispose();
    this.#widget = undefined;
  }
  open() {
    if (!this.#isAllowed) {
      this.#host.log.warn("The project does not allow the chat on this host.");
    } else if (this.#widget) {
      this.#state.widget = "open";
      this.#widget.open();
    } else {
      this.#wanted = "open";
      this.show();
    }
  }
  close() {
    if (this.#widget) {
      this.#state.widget = "closed";
      this.#widget.close();
      return;
    }
    this.#wanted = "closed";
    this.#widgetState = "closed";
    if (this.#state.widget === "open") {
      this.#state.widget = "closed";
    }
  }
  setTheme(theme: ConversationTheme) {
    this.#theme = mergeThemes(this.#theme, theme);
    this.#applyTheme();
  }
  #applyTheme() {
    const { config, log } = this.#host;
    this.#widget?.setTheme(
      themeCss(
        mergeThemes(config.conversations?.theme, this.#theme),
        this.#settings.color,
        (message) => log.warn(message)
      )
    );
  }

  // What the visitor does in the widget.

  #reportState() {
    this.#host.capture("$conversations_widget_state_changed", {
      state: this.#widgetState,
      ticketId: this.#ticket ?? null,
      view: this.#view,
    });
  }
  #changeState(state: WidgetState) {
    this.#widgetState = state;
    this.#reportState();
    this.#state.widget = state;
    this.#stopPolling();
    this.#startPolling();
    if (state === "open" && this.#view === "messages") {
      this.#readUnread();
    }
  }
  async #openTicket(id: string) {
    this.#select(id);
    this.#lastMessage = undefined;
    this.#view = "messages";
    this.#widget?.clearMessages();
    this.#widget?.setView("messages");
    this.#widget?.setResolved(this.#isResolved);
    this.#startPolling();
    await this.#loadMessages();
    if (this.#widgetState === "open") {
      this.#readUnread();
    }
  }
  #startNew() {
    this.#ticket = undefined;
    this.#state.ticketId = undefined;
    this.#lastMessage = undefined;
    this.#view = "messages";
    this.#widget?.setView("messages");
    this.#widget?.setResolved(false);
    this.#widget?.clearMessages(true);
  }
  async #showTickets() {
    this.#view = "tickets";
    this.#widget?.setView("tickets");
    this.#widget?.setLoading();
    await this.#loadTickets();
    this.#startPolling();
    this.#host.capture("$conversations_back_to_tickets");
  }

  // Keeping up with the server.

  get #isResolved() {
    return (
      this.#tickets.find(({ id }) => id === this.#ticket)?.status === "resolved"
    );
  }
  get #isOffline() {
    return navigator.onLine && this.#failures >= mostFailures;
  }
  #follow(status: number) {
    if (status !== 0) {
      this.#failures = 0;
    } else if (navigator.onLine) {
      this.#failures += 1;
    }
    if (status === 429) {
      this.#refusals += 1;
    } else if (status >= 200 && status < 300) {
      this.#refusals = 0;
    }
  }
  #readUnread() {
    const ticket = this.#ticket;
    if (this.#unread === 0 || !ticket) {
      return;
    }
    const mark = async () => {
      const visitor = this.#visitor;
      const reply = await this.#api.markRead(ticket);
      if (visitor === this.#visitor) {
        this.#unread = numberOf(reply.unread_count) ?? 0;
        this.#widget?.setUnread(0);
      }
    };
    quietly(mark());
  }
  async #loadMessages() {
    const ticket = this.#ticket;
    const visitor = this.#visitor;
    if (!ticket) {
      return;
    }
    const reply = await quietly(this.#api.messages(ticket, this.#lastMessage));
    if (!reply || visitor !== this.#visitor || ticket !== this.#ticket) {
      return;
    }
    const unread = numberOf(reply.unread_count);
    if (unread !== undefined) {
      this.#unread = unread;
      this.#widget?.setUnread(unread);
      if (this.#widgetState === "open") {
        this.#readUnread();
      }
    }
    this.#setStatus(ticket, textOf(reply.ticket_status));
    const messages = listOf(reply.messages).filter(isRecord).map(readMessage);
    const last = messages.at(-1);
    if (last) {
      this.#widget?.addMessages(messages);
      this.#lastMessage = last.time;
    }
  }
  #setStatus(id: string, status: string | undefined) {
    const known = this.#tickets.find((ticket) => ticket.id === id);
    if (!status || !known || known.status === status) {
      return;
    }
    this.#tickets = this.#tickets.map((ticket) =>
      ticket === known ? { ...ticket, status } : ticket
    );
    this.#widget?.setTickets(this.#tickets, true);
    this.#widget?.setResolved(this.#isResolved);
  }
  async #loadTickets() {
    const visitor = this.#visitor;
    const reply = await quietly(this.#api.tickets());
    if (!reply || visitor !== this.#visitor) {
      return;
    }
    this.#awaitsTickets = false;
    this.#tickets = readTickets(reply);
    this.#unread = this.#countUnread();
    this.#widget?.setTickets(this.#tickets, this.#tickets.length > 0);
    this.#widget?.setUnread(this.#unread);
    this.#widget?.setResolved(this.#isResolved);
  }
  async #refreshMessages() {
    if (this.#isLoadingMessages || !this.#ticket || this.#isOffline) {
      return;
    }
    this.#isLoadingMessages = true;
    try {
      await this.#loadMessages();
    } finally {
      this.#isLoadingMessages = false;
    }
  }
  async #refreshTickets() {
    if (this.#isLoadingTickets || this.#isOffline) {
      return;
    }
    this.#isLoadingTickets = true;
    try {
      await this.#loadTickets();
    } finally {
      this.#isLoadingTickets = false;
    }
  }
  #startPolling() {
    if (!this.#isPolling && !this.#isClosed) {
      this.#isPolling = true;
      this.#poll += 1;
      quietly(this.#refresh(this.#poll));
    }
  }
  async #refresh(poll: number) {
    if (this.#view === "messages") {
      await this.#refreshMessages();
    } else if (this.#view === "tickets") {
      await this.#refreshTickets();
    }
    if (!this.#isPolling || poll !== this.#poll) {
      return;
    }
    if (this.#hasWork) {
      this.#timer = setTimeout(
        () => quietly(this.#refresh(poll)),
        this.#interval
      );
    } else {
      this.#isPolling = false;
    }
  }
  get #hasWork() {
    if (this.#view === "messages") {
      return this.#ticket !== undefined;
    }
    return (
      this.#view === "tickets" &&
      (this.#tickets.length > 0 || this.#awaitsTickets)
    );
  }
  get #interval() {
    if (this.#refusals > 0) {
      return Math.min(
        openInterval * 2 ** (this.#refusals - 1),
        slowestInterval
      );
    }
    return this.#widgetState === "open" ? openInterval : closedInterval;
  }
  #stopPolling() {
    clearTimeout(this.#timer);
    this.#isPolling = false;
    this.#poll += 1;
  }
  #resume() {
    this.#failures = 0;
    this.#refusals = 0;
    if (this.#isPolling) {
      this.#stopPolling();
      this.#startPolling();
    }
  }

  /** Show the conversations of a visitor whose identity the page proved or dropped. */
  followIdentity() {
    this.#visitor += 1;
    this.#awaitsTickets = true;
    this.#ticket = undefined;
    this.#state.ticketId = undefined;
    this.#lastMessage = undefined;
    this.#tickets = [];
    this.#unread = 0;
    this.#widget?.clearMessages(true);
    this.#widget?.setTickets([], false);
    this.#widget?.setUnread(0);
    this.#widget?.setIdentity(this.#api.identity !== undefined);
    const load = async () => {
      const visitor = this.#visitor;
      const tickets = readTickets(await this.#api.tickets());
      if (visitor !== this.#visitor || this.#isClosed) {
        return;
      }
      this.#awaitsTickets = false;
      const view = this.#chooseView(tickets);
      this.#view = view;
      this.#widget?.setTickets(tickets, tickets.length > 0);
      this.#widget?.setUnread(this.#unread);
      this.#widget?.setResolved(this.#isResolved);
      this.#widget?.setView(view);
      if (this.#widget) {
        this.#startPolling();
      }
      if (view === "messages") {
        await this.#loadMessages();
      }
    };
    quietly(load());
  }

  /** Forget the visitor's conversations on this browser. */
  forget() {
    this.dispose();
    this.#state.clear();
  }
  dispose() {
    this.#controller.abort();
    this.#stopEvents();
    this.#removeWidget();
    this.#api.cancel();
  }
}
