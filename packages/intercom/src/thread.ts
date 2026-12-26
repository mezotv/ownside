import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Chat, ChatMessage, MessageAction } from "@ownside/widget/chat";

import { messageFacts } from "./analytics.js";
import { relatedOrigin } from "./article-contact.js";
import { filesOf } from "./attachments-view.js";
import { escapeHtml } from "./blocks.js";
import { createCalendar } from "./calendar.js";
import type { Cards } from "./cards.js";
import { carouselAction, createCarousel } from "./carousel.js";
import { createCartBar } from "./cart-bar.js";
import {
  idOf,
  lastAdminPart,
  partsOf,
  remember,
  roleOf,
  rowsOf,
  secondsOf,
} from "./data.js";
import { createEmailGate, gatePart } from "./email-gate.js";
import { codeOf, reportFailure } from "./errors.js";
import { createFinUi, finUiParams } from "./fin-ui.js";
import { createHandoff } from "./handoff.js";
import { articleParams, conversationAttributes, createIntro } from "./intro.js";
import { pageData } from "./page-data.js";
import { actionKinds, messageOf, replyOptionsOf } from "./parts.js";
import { conversationView } from "./paths.js";
import { createPlan } from "./plan.js";
import { openConversationOf } from "./refused.js";
import {
  reportAnswer,
  reportQuickReply,
  reportReply,
  reportSuggestions,
  reportTyped,
} from "./reports.js";
import type { Services } from "./services.js";
import type { Answer, SendOptions } from "./session.js";
import { cartToken } from "./shop-cart.js";
import { createSpecialParts } from "./special-parts.js";
import { createStreams } from "./streams.js";
import { createSuggestions } from "./suggestions.js";
import { createSync, isUnseen } from "./sync.js";
import {
  createTypingSuggestions,
  dismissReply,
  typedPart,
} from "./typing-suggestions.js";

const replyTimeout = 20_000;
const refetchDelay = 2000;
const outdatedPart = "outdated";
/** Tells the service that a voice call goes on in writing. */
export const callOrigin = "Fin Voice handoff";
/** Tells the service that the layout opened by itself where it was. */
export const reopenOrigin = "Messenger open on conversation route";

export interface Outgoing {
  blocks: Fields[];
  /** Fields that only the first message of a conversation has. */
  extra?: Fields | undefined;
  /** The page started the conversation. */
  fromPage?: boolean | undefined;
  /** The product that the message is about. */
  product?: Fields | undefined;
  /** The report about the composer went out before. */
  reported?: boolean | undefined;
  /** The step of a plan that the message is about. */
  step?: string | undefined;
  /** A ready-made question that the visitor chose. */
  suggestion?: Fields | undefined;
  /** The visitor wrote it in the composer. */
  typed: boolean;
  uuid: string;
}
export interface ThreadHandlers {
  /** The conversation has new content, or was read. */
  changed: () => void;
  /** The messages of the open conversation were drawn again. */
  drew: () => void;
  /** Store the email address that the visitor entered. */
  identify: (email: string) => Promise<string | undefined>;
  /** Cards of apps in the messages. */
  cards: Cards;
  /** The visitor sends the first message of a conversation. */
  starting: () => void;
}

// oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
const textBlock = (text: string): Fields => ({
  type: "paragraph",
  text: escapeHtml(text).replaceAll("\n", "<br>"),
});

/** The conversation that is open, and everything that the visitor sends in it. */
export const createThread = (
  services: Services,
  chat: () => Chat | undefined,
  { cards: apps, changed, drew, identify, starting }: ThreadHandlers
) => {
  const {
    analytics,
    data,
    emit,
    labels,
    layout,
    metrics,
    publish,
    salesforce,
    session,
    signal,
    sounds,
  } = services;
  /** Undefined while no conversation is open, and "new" before the first message. */
  let current: string | undefined;
  let stale = 0;
  /** The open conversation was drawn and reported. */
  let settled = false;
  /** The conversation that the visitor opened, unlike one that just started. */
  let visited: string | undefined;
  /** A new conversation is reported after the service allowed it. */
  let unseen = false;
  /** The new conversation took the place of another one. */
  let beside = false;
  const failed = new Map<string, Outgoing>();
  const errors = new Map<string, string>();
  const started = new Set<string>();
  /** Conversations with content that the visitor had not seen yet. */
  const fresh = new Set<string>();
  /** Conversations with content that came while the visitor was away. */
  const waiting = new Set<string>();
  const loading = new Set<string>();
  const handOff = createHandoff(services, () => chat()?.close());

  const conversation = () => data.conversations.get(current ?? "") ?? {};
  const setCurrent = (id: string | undefined) => {
    if (id !== current) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      typed.clear();
      current = id;
      emit("change", id === "new" ? null : (id ?? null));
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    sync.start();
  };

  const streams = createStreams(services);
  const suggestions = createSuggestions(services);
  const intro = createIntro(
    services,
    () => suggestions.current() !== undefined
  );
  const typed = createTypingSuggestions(services, {
    conversation: () => current,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    draw: () => draw(),
  });
  const calendar = createCalendar(services, {
    conversation: () => current,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    draw: () => draw(),
  });
  const carousel = createCarousel(services, {
    ask(id, text, product) {
      if (id === current) {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        void send([textBlock(text)], { product });
      }
    },
    conversation: () => conversation(),
    renew(id) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void load(id);
    },
  });
  const cart = createCartBar(services, () => conversation());
  const plan = createPlan(services, {
    conversation: () => conversation(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    draw: () => draw(),
    send(title, step) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void send([textBlock(title)], { step });
    },
  });
  const special = createSpecialParts(services, {
    conversation: () => conversation(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    draw: () => draw(),
    identify,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    leave: () => logNew(),
  });
  const gate = createEmailGate(
    services,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    () => draw(),
    identify
  );
  const forms = createFinUi(services, () => current);
  const cardsOf = (part: Fields) =>
    isFields(part.calendar_card_content)
      ? [calendar.card(part)]
      : [...plan.cards(part), ...carousel.cards(part)];
  /** Everything that a part shows. A form replaces the text of its part. */
  const contentOf = (part: Fields, latest: boolean) => {
    const message = messageOf(part, {
      error: errors.get(idOf(part.id)),
      labels,
      latest,
    });
    const extra = special.draw(part);
    const cards = [...cardsOf(part), ...(extra?.cards ?? [])];
    const body = forms.form(part);
    if (!message && !extra && !cards.length && !body) {
      return;
    }
    const { content, ...rest } = message ?? {};
    const shown = body ?? apps.body(part, conversation());
    return {
      ...rest,
      ...(content && !body && { content }),
      ...extra,
      cards,
      ...(shown && { body: shown }),
    };
  };

  const draw = () => {
    const messages = chat()?.messages;
    if (!messages || current === undefined) {
      return;
    }
    const parts = [
      ...partsOf(conversation()),
      ...(current === "new"
        ? [...intro.parts(), ...suggestions.parts()]
        : streams.parts(current)),
      ...typed.parts(),
    ];
    const wanted = new Set(parts.map((part) => idOf(part.id)));
    const sent = new Set(parts.map((part) => idOf(part.client_assigned_uuid)));
    for (const { id, status } of messages.messages) {
      const local = status === "sending" || status === "failed";
      if (local ? sent.has(id) : !wanted.has(id)) {
        messages.remove(id);
      }
    }
    for (const part of parts) {
      const message = contentOf(part, part === parts.at(-1));
      if (message) {
        messages.upsert({
          author: "agent",
          id: idOf(part.id),
          ...message,
          ...(carousel.has(part) && { kind: "products" }),
        });
      }
    }
    const asks = current === "new" && gate.required;
    if (asks) {
      messages.upsert(gate.message());
    }
    if (data.outdated) {
      messages.upsert({
        actions: [{ id: actionKinds.reload, label: labels.reload }],
        author: "system",
        content: { type: "text", value: labels.outdated },
        id: outdatedPart,
      });
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    sync.awaitEnd();
    cart.draw();
    const { composer_state: state, prevent_end_user_replies: closed } =
      conversation();
    const visibility = textOf(fieldsOf(state).visibility);
    chat()?.composer.setEnabled(
      !closed &&
        !asks &&
        visibility !== "hidden" &&
        !(current === "new" && suggestions.only)
    );
    drew();
  };

  const report = (type: string, what: string, refused?: Answer) =>
    reportFailure(emit, { type, what }, codeOf(refused));
  /** Conversations in which someone sent a file. */
  const withFiles = new Set<string>();
  const media = async (id: string) => {
    if (filesOf(await session.read(`/conversations/${id}/media`)).length) {
      withFiles.add(id);
    }
  };
  const markRead = async (id: string) => {
    const known = data.conversations.get(id);
    if (known) {
      if (known.read === false || fresh.has(id)) {
        analytics({
          conversation: id,
          facts: messageFacts(known),
          name: "Viewed Message",
          passive: true,
        });
      }
      fresh.delete(id);
      waiting.delete(id);
      sounds.see(known);
      data.conversations.set(id, { ...known, read: true });
      changed();
    }
    publish("ConversationSeen", { conversationId: id });
    const answer = await session.read(`/conversations/${id}/read`);
    const read = answer?.read_at;
    const seen = data.conversations.get(id);
    if (!answer || !seen || signal.aborted) {
      return;
    }
    data.conversations.set(id, {
      ...seen,
      ...(isPresent(read) && { read_at: read }),
    });
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    sync.recover(id, answer);
  };

  /** Mark as read now, or when the visitor is back at the page. */
  const see = (id: string) => {
    if (document.visibilityState === "visible" || document.hasFocus()) {
      void markRead(id);
    } else {
      waiting.add(id);
    }
  };

  /** Load a conversation. Only the newest answer for the open one is drawn. */
  const load = async (
    id: string,
    origin?: string,
    direct = false,
    extra: Fields = {}
  ) => {
    loading.add(id);
    const answer = await session.read(
      `/conversations/${id}`,
      {
        ...(origin && { request_origin: origin }),
        ...extra,
      },
      {
        onFailure(refused) {
          if (direct) {
            report("conversation_load_failed", "load a conversation", refused);
          }
        },
      }
    );
    // When several loads run at once, only the first answer marks as read.
    const first = loading.delete(id);
    if (!answer || signal.aborted) {
      return;
    }
    const open = id === current && chat()?.isOpen;
    if (open && answer.read === false) {
      fresh.add(id);
    }
    data.loaded.add(id);
    remember(data, open ? { ...answer, read: true } : answer);
    if (id === current && isPresent(answer.interaction_mode)) {
      session.state.interaction = textOf(answer.interaction_mode);
    }
    if (!open) {
      sounds.announce([answer]);
    }
    void salesforce.review([answer]);
    handOff(answer);
    if (id === current) {
      draw();
      plan.open();
      if (settled) {
        apps.report(conversation(), false);
        carousel.report(false);
      }
    }
    changed();
    if (open && settled && first && isUnseen(answer)) {
      see(id);
    }
  };
  const sync = createSync(services, {
    changed() {
      draw();
      changed();
    },
    current: () => (current === "new" || !chat()?.isOpen ? undefined : current),
    load(id, origin, extra) {
      void load(id, origin, false, extra);
    },
  });

  const viewFacts = (id: string): Fields => {
    const ticket = fieldsOf(data.conversations.get(id)?.ticket);
    return {
      conversation_id: id,
      self_serve_suggestions_enabled: typed.enabled(),
      url: metrics.pageUrl(),
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      ...(ticket.id !== undefined && {
        ticket_type_id: ticket.ticket_type_id,
        status: fieldsOf(ticket.current_status).type,
      }),
      fin_only: metrics.finOnly,
    };
  };
  const logViewed = (id: string) =>
    metrics.add(["viewed", "conversation"], viewFacts(id));
  const logNew = () =>
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["viewed", "new_conversation"], {
      self_serve_suggestions_enabled: typed.enabled(),
      url: metrics.pageUrl(),
      fin_only: metrics.finOnly,
    });
  /** Only the widget has a place for messages beside its other tabs. */
  const logMessages = () => {
    if (layout.name === "widget") {
      metrics.add(["viewed", "messages"]);
    }
  };
  const logReceived = (id: string) => {
    const shown = data.conversations.get(id) ?? {};
    apps.report(shown, true);
    reportReply(metrics, id, shown);
    const { id: ticket, ticket_type_id: type } = fieldsOf(shown.ticket);
    if (ticket !== undefined) {
      metrics.add(
        ["received", "ticket_details", "messenger", "in_conversation"],
        { ticket_type_id: type }
      );
    }
  };
  /** Intercom also marks a ticket with news as read, once for each view of it. */
  const markTicket = (id: string) => {
    if (fieldsOf(data.conversations.get(id)?.ticket).read === false) {
      for (let count = 3; count > 0; count -= 1) {
        void markRead(id);
      }
    }
  };
  /** A link in a conversation led to another one. */
  const logLinked = (id: string, origin: string | undefined) => {
    if (origin === relatedOrigin) {
      logMessages();
      logViewed(id);
      return;
    }
    if (!origin) {
      logReceived(id);
    }
    logViewed(id);
    void media(id);
    void markRead(id);
  };

  const open = async (
    id: string,
    origin?: string,
    { fromProduct = false, linked = false } = {}
  ) => {
    visited = origin === reopenOrigin ? undefined : id;
    settled = false;
    stale += 1;
    const view = stale;
    setCurrent(id);
    chat()?.messages.clear();
    draw();
    const notified = origin === "Notification Click";
    if (notified) {
      const message = partsOf(conversation())[0] ?? {};
      metrics.add(["received", "message", "in_app", "from_notification"], {
        conversation_id: id,
        message_id: idOf(message.id),
        message_type: message.message_style === 1 ? "post" : "chat",
      });
      metrics.add(["viewed", "messages"]);
      logReceived(id);
      logViewed(id);
      await Promise.all([load(id, reopenOrigin), load(id, origin)]);
    } else {
      await load(id, origin, true);
    }
    if (view !== stale || signal.aborted) {
      return;
    }
    const called = origin === callOrigin;
    if (called) {
      logViewed(id);
      logViewed(id);
    } else if (linked) {
      logLinked(id, origin);
    } else if (!notified) {
      carousel.report(true);
      logReceived(id);
      logViewed(id);
      if (origin !== reopenOrigin && !fromProduct) {
        logMessages();
      }
    }
    carousel.report(false);
    carousel.prepare();
    settled = true;
    if (origin !== reopenOrigin && layout.name !== "spotlight") {
      void media(id);
    }
    if (called) {
      void media(id);
    }
    void markRead(id);
    markTicket(id);
  };

  /** Show the open conversation again after a view that belongs to it. */
  const resume = () => {
    const id = current;
    if (id === undefined) {
      return;
    }
    draw();
    carousel.report(false);
    logReceived(id);
    logViewed(id);
    void media(id);
    void markRead(id);
  };

  const replyParams = (id: string): Fields => {
    const parts = partsOf(conversation());
    const admin = lastAdminPart(conversation());
    const time = secondsOf(admin?.created_at);
    return {
      last_admin_part_client_uuid: admin?.client_assigned_uuid ?? null,
      last_admin_part_created_at:
        time === undefined ? null : new Date(time).toISOString(),
      last_admin_part_id: admin ? idOf(admin.id) : null,
      nexus_connection_status: JSON.stringify({
        ...data.connection,
        globalConnectionState: data.connection.nexusConnectionState,
      }),
      part_ids: parts.map((part) => `${idOf(part.id)},`).join(""),
      self_serve_suggestions_match:
        data.open.self_serve_suggestions_match === true,
      ...(data.conversations.get(id)?.snapshot_id
        ? { snapshot_id: data.conversations.get(id)?.snapshot_id }
        : null),
    };
  };
  const commonFacts = { is_annotated: false, within_office_hours: true };

  const showLocal = (outgoing: Outgoing, status: "failed" | "sending") => {
    const message = messageOf(
      {
        author: { is_self: true },
        blocks: outgoing.blocks,
        id: outgoing.uuid,
      },
      { labels, latest: true }
    );
    if (message) {
      const actions: MessageAction[] =
        status === "failed"
          ? [{ id: actionKinds.retry, label: labels.retry }]
          : [];
      chat()?.messages.upsert({ ...message, actions, status });
    }
  };
  const settle = (outgoing: Outgoing, ok: boolean) => {
    if (ok) {
      failed.delete(outgoing.uuid);
      chat()?.messages.remove(outgoing.uuid);
    } else {
      sounds.play("failed");
      failed.set(outgoing.uuid, outgoing);
      showLocal(outgoing, "failed");
    }
  };

  const post = async (path: string, params: Fields, options: SendOptions) => {
    const answer = await quietly(session.send(path, params, options));
    if (!answer?.ok) {
      options.onFailure?.(answer);
      return;
    }
    return fieldsOf(answer.value);
  };

  const reply = async (id: string, outgoing: Outgoing) => {
    const plain = outgoing.blocks.every((block) => block.type === "paragraph");
    const params = {
      blocks: JSON.stringify(outgoing.blocks),
      client_assigned_uuid: outgoing.uuid,
      created_at: String(new Date()),
      ...(outgoing.step
        ? {
            plan_step_id: outgoing.step,
            self_serve_suggestions_match:
              data.open.self_serve_suggestions_match === true,
          }
        : {
            ...replyParams(id),
            ...(outgoing.product && {
              product_context: JSON.stringify(outgoing.product),
            }),
            ...pageData(services),
            ...finUiParams(data),
          }),
    };
    if (outgoing.typed) {
      reportTyped(metrics, id);
    }
    const part = await post(`/conversations/${id}/reply`, params, {
      onFailure: (refused) =>
        report("message_send_failed", "send a message", refused),
      timeout: replyTimeout,
      traced: true,
    });
    settle(outgoing, part !== undefined);
    if (!part) {
      return;
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    addPart(id, part);
    void salesforce.send(id, part);
    analytics({
      conversation: id,
      facts: messageFacts(conversation()),
      name: "Sent a Reply",
    });
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["sent", "reply", "messenger", "in_conversation"], {
      conversation_id: id,
      comment_id: idOf(part.id),
      is_attachment: !plain,
      ...commonFacts,
      from_messenger_suggested_content: false,
      fin_only: metrics.finOnly,
    });
    if (!plain) {
      // The media list is stale after a file was added.
      void media(id);
      void media(id);
    }
  };
  const addPart = (id: string, part: Fields) => {
    const known = data.conversations.get(id) ?? { id };
    const parts = rowsOf(known.conversation_parts);
    data.conversations.set(id, {
      ...known,
      conversation_parts: [
        ...parts.filter((item) => idOf(item.id) !== idOf(part.id)),
        part,
      ],
      updated_at: part.created_at ?? known.updated_at,
    });
    if (id === current) {
      draw();
    }
    changed();
  };

  /** Read the media and tell that the visitor saw it, as often as the layout does. */
  const seeCreated = (id: string, typedMessage: boolean) => {
    const { name } = layout;
    const times = name === "widget" && typedMessage ? 2 : 1;
    for (let count = times; count > 0; count -= 1) {
      if (name !== "spotlight") {
        void media(id);
      }
      void markRead(id);
    }
  };
  /** Send a refused first message to the conversation that is already open. */
  const continueOpen = async (
    outgoing: Outgoing,
    refused: Answer | undefined
  ) => {
    const id = await openConversationOf(
      services,
      "recover_refused_new_conversation",
      refused,
      conversationView()
    );
    if (!id) {
      return false;
    }
    await load(id, "Refused new conversation");
    if (!data.conversations.has(id) || signal.aborted) {
      return false;
    }
    if (current === "new") {
      setCurrent(id);
      draw();
    }
    for (let count = 2; count > 0; count -= 1) {
      logReceived(id);
      logViewed(id);
      void media(id);
      void markRead(id);
    }
    await reply(id, { ...outgoing, typed: false });
    return true;
  };
  /** What the visitor saw before the first message. */
  const contextOf = ({ fromPage }: Outgoing): Fields => {
    if (
      fromPage &&
      data.features.start_conversation_skips_inbound_suggestions === true
    ) {
      return {};
    }
    return intro.botId === undefined
      ? suggestions.passed()
      : { bot_intro: intro.botId };
  };
  const create = async (outgoing: Outgoing) => {
    if (outgoing.typed && !outgoing.reported) {
      reportTyped(metrics);
    }
    if (unseen && layout.name === "spotlight") {
      logNew();
    }
    unseen = false;
    starting();
    const shopToken =
      data.features.fin_ecommerce_sync_cart === true ? cartToken() : undefined;
    let refusal: Answer | undefined;
    const answer = await post(
      "/messages",
      {
        blocks: JSON.stringify(outgoing.blocks),
        browser_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        client_assigned_uuid: outgoing.uuid,
        created_at: String(new Date()),
        ...(gate.email && { email: gate.email }),
        messenger_open_request_id: data.openRequestId,
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        role_matching_data: JSON.stringify({
          pingRole: roleOf(data.user.role),
          matchingRole: textOf(data.open.user_role)
            ? roleOf(data.open.user_role)
            : undefined,
        }),
        self_serve_suggestions_match:
          data.open.self_serve_suggestions_match === true,
        ...(outgoing.suggestion && {
          smart_suggestion: JSON.stringify(outgoing.suggestion),
        }),
        ...pageData(services),
        ...(shopToken && { shopify_cart_token: shopToken }),
        ...finUiParams(data),
        ...contextOf(outgoing),
        ...(data.open.resolution_bot_behavior_version_id && {
          resolution_bot_behavior_version_id:
            data.open.resolution_bot_behavior_version_id,
        }),
        ...conversationAttributes(services),
        ...articleParams(intro),
        ...outgoing.extra,
      },
      {
        onFailure(refused) {
          refusal = refused;
        },
        traced: true,
      }
    );
    if (!answer) {
      if (!(await continueOpen(outgoing, refusal))) {
        settle(outgoing, false);
        report("conversation_create_failed", "start a conversation", refusal);
      }
      return;
    }
    settle(outgoing, true);
    const id = remember(data, { ...answer, read: true });
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["sent", "message", "messenger", "in_new_conversation"], {
      conversation_id: id,
      is_attachment: false,
      ...commonFacts,
      from_suggestion: false,
      from_messenger_suggested_content: false,
      fin_only: metrics.finOnly,
    });
    if (current === "new") {
      setCurrent(id);
      draw();
    }
    if (!started.has(id)) {
      started.add(id);
      emit("start", id);
      analytics({ name: "Started New Conversation" });
    }
    logViewed(id);
    const again = outgoing.typed || beside;
    if (again && layout.name === "widget") {
      logViewed(id);
    } else {
      logMessages();
    }
    changed();
    seeCreated(id, again);
  };

  const send = async (
    blocks: Fields[],
    {
      extra,
      fromPage,
      product,
      reported,
      step,
      suggestion,
      typed: written = false,
      uuid,
    }: Partial<Outgoing> = {}
  ) => {
    if (current === undefined || !blocks.length) {
      return;
    }
    typed.clear();
    const outgoing: Outgoing = {
      blocks,
      extra,
      fromPage,
      product,
      reported,
      step,
      suggestion,
      typed: written,
      uuid: uuid ?? crypto.randomUUID(),
    };
    showLocal(outgoing, "sending");
    sounds.play("submit");
    await (current === "new" ? create(outgoing) : reply(current, outgoing));
  };

  /** Start a conversation about one of the topics that the workspace offers. */
  const choose = async (uuid: string) => {
    const offer = suggestions.current();
    const suggestion = suggestions.find(uuid);
    if (!offer || !suggestion || gate.holds()) {
      return;
    }
    const outgoing: Outgoing = {
      blocks: [textBlock(textOf(suggestion.text) ?? "")],
      typed: false,
      uuid: crypto.randomUUID(),
    };
    showLocal(outgoing, "sending");
    chat()?.composer.setEnabled(false);
    const answer = await post(
      "/custom_bots/trigger_inbound_conversation",
      {
        client_assigned_uuid: outgoing.uuid,
        id: uuid,
        messenger_open_request_id: data.openRequestId,
        self_serve_suggestions_match:
          data.open.self_serve_suggestions_match === true,
        upfront_email_gate: gate.reason(),
        ...conversationAttributes(services),
        ...articleParams(intro),
      },
      {
        onFailure: (refused) =>
          report("conversation_create_failed", "start a conversation", refused),
      }
    );
    chat()?.messages.remove(outgoing.uuid);
    if (!answer) {
      draw();
      return;
    }
    const id = remember(data, { ...answer, read: true });
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["sent", "message", "messenger", "in_new_conversation"], {
      conversation_id: id,
      is_attachment: false,
      ...commonFacts,
      from_suggestion: true,
      from_messenger_suggested_content: false,
      trigger_type: "custom_bot",
      fin_only: metrics.finOnly,
    });
    if (current === "new") {
      setCurrent(id);
      draw();
    }
    if (!started.has(id)) {
      started.add(id);
      emit("start", id);
      analytics({ name: "Started New Conversation" });
    }
    changed();
    const known = data.conversations.get(id) ?? {};
    reportReply(metrics, id, known, false);
    logViewed(id);
    reportSuggestions(metrics, known);
    reportReply(metrics, id, known, false);
    logViewed(id);
    suggestions.chosen(offer, suggestion);
    seeCreated(id, true);
  };

  /** Send an answer that the service suggested for the text so far. */
  const chooseTyped = async (uuid: string) => {
    const id = current;
    const choice = typed.pick(uuid);
    if (id === undefined || !choice) {
      return;
    }
    const { offer, query, suggestion } = choice;
    const outgoing: Outgoing = {
      blocks: [textBlock(textOf(suggestion.text) ?? "")],
      typed: false,
      uuid: crypto.randomUUID(),
    };
    const isNew = id === "new";
    chat()?.composer.setValue("");
    showLocal(outgoing, "sending");
    sounds.play("submit");
    const answer = await post(
      isNew ? "/messages" : `/conversations/${id}/reply`,
      {
        client_assigned_uuid: outgoing.uuid,
        composer_suggestion: JSON.stringify(suggestion),
        ...(isNew
          ? { browser_tz: Intl.DateTimeFormat().resolvedOptions().timeZone }
          : { conversation_id: id }),
      },
      { nested: false, traced: true }
    );
    settle(outgoing, answer !== undefined);
    if (!answer) {
      return;
    }
    let known = id;
    if (isNew) {
      known = remember(data, { ...answer, read: true });
      setCurrent(known);
      emit("start", known);
      analytics({ name: "Started New Conversation" });
      draw();
    } else {
      addPart(id, answer);
      void salesforce.send(id, answer);
    }
    metrics.add(
      isNew
        ? ["sent", "message", "messenger", "in_new_conversation"]
        : ["sent", "reply", "messenger", "in_conversation"],
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        conversation_id: known,
        is_attachment: false,
        ...commonFacts,
        from_messenger_suggested_content: true,
        fin_only: metrics.finOnly,
      }
    );
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["clicked", "composer_smart_suggestions"], {
      conversation_id: known,
      conversationSuggestions: offer,
      composerContent: query,
      suggestion,
    });
  };

  const partOf = (message: ChatMessage) =>
    partsOf(conversation()).find((part) => idOf(part.id) === message.id) ?? {};

  const quickReply = async (id: string, part: Fields, uuid: string) => {
    const option = replyOptionsOf(part).find(
      (item) => idOf(item.uuid) === uuid
    );
    if (!option) {
      return;
    }
    const answer = await post(
      `/conversations/${id}/quick_reply`,
      {
        client_assigned_uuid: crypto.randomUUID(),
        conversation_part: JSON.stringify({
          id: part.id,
          reply_option: option,
        }),
      },
      { traced: true }
    );
    if (answer) {
      analytics({
        conversation: id,
        facts: messageFacts(conversation()),
        name: "Sent a Reply",
      });
      addPart(id, answer.blocks ? answer : { ...answer, blocks: [option] });
      reportQuickReply(metrics, id, { answer, option, part });
    }
  };
  const rate = async (id: string, uuid: string, index: string) => {
    await session.read(`/conversations/${id}/rate`, {
      rating_index: Number(index),
      rating_uuid: uuid,
    });
    const name = "ConversationRating post-submit";
    await load(id, `${name} refetch`);
    later(signal, refetchDelay, () => {
      void load(id, `${name} delayed refetch`);
    });
  };

  /** Report the words of the bot, which come after the view. */
  const tellIntro = () => reportReply(metrics, undefined, intro.spoken());

  /** Show the topics that the workspace offers for a new conversation. */
  const suggest = () => {
    if (current === "new") {
      // The question for an email address delays the report about the topics.
      const late = gate.reason() === "required";
      if (!late) {
        suggestions.tell();
      }
      draw();
      if (unseen && layout.name !== "spotlight") {
        unseen = false;
        reportReply(metrics, undefined, intro.greeting());
        logNew();
        logMessages();
        tellIntro();
      }
      if (late) {
        suggestions.tell();
      }
    }
  };

  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  return {
    /** Handle a button inside a message. */
    act(message: ChatMessage, action: MessageAction) {
      const id = current;
      const [kind, ...rest] = action.id.split(":");
      const [first = "", second = ""] = rest;
      if (id === undefined) {
        return;
      }
      const part = partOf(message);
      if (special.act(part, action)) {
        return;
      }
      if (kind === actionKinds.step) {
        plan.act(rest.join(":"), action.label);
      } else if (kind === actionKinds.calendar) {
        calendar.act(part, rest);
      } else if (kind === carouselAction) {
        carousel.act(part, rest);
      } else if (kind === actionKinds.reload) {
        window.location.reload();
      } else if (kind === actionKinds.retry) {
        const outgoing = failed.get(message.id);
        if (outgoing) {
          void send(outgoing.blocks, outgoing);
        }
      } else if (kind === actionKinds.reply && message.id === typedPart) {
        if (first === dismissReply) {
          typed.dismiss();
        } else {
          void chooseTyped(first);
        }
      } else if (kind === actionKinds.reply) {
        void (id === "new" ? choose(first) : quickReply(id, part, first));
      } else if (kind === actionKinds.rate) {
        void rate(id, first, second);
      } else if (kind === actionKinds.react) {
        void session.read(`/conversations/${id}/react`, {
          reaction_index: Number(first),
        });
      }
    },
    /** Send the answer to a question about the visitor. */
    async answer(message: ChatMessage, value: string) {
      const id = current;
      if (message.id === gatePart) {
        await gate.answer(value);
        return;
      }
      const part = partOf(message);
      if (special.answer(part, value)) {
        return;
      }
      const attribute = rowsOf(fieldsOf(part.form).attributes).find(
        (item) => !isPresent(item.value)
      );
      if (id === undefined || !attribute || !value) {
        return;
      }
      const email = attribute.identifier === "email";
      if (email && !/^(?=\S+$).[^@]*@.+\..+$/u.test(value)) {
        errors.set(message.id, labels.invalidEmail);
        draw();
        return;
      }
      errors.delete(message.id);
      const answer = await session.read(`/conversations/${id}/form`, {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        form_params: JSON.stringify({
          identifier: attribute.identifier,
          value,
          conversation_part_id: part.id,
        }),
      });
      if (!answer) {
        errors.set(message.id, labels.formError);
        draw();
        return;
      }
      reportAnswer(metrics, id, { attribute, part, value });
      if (email) {
        analytics({ name: "Provided Email Address" });
        emit("email");
      }
      const changedPart = answer.form ? answer : undefined;
      if (changedPart) {
        addPart(id, changedPart);
      } else {
        remember(data, answer);
        draw();
      }
    },
    carousel,
    cart,
    /** Forget which conversation is open. */
    close(hidden = false) {
      stale += 1;
      if (
        hidden &&
        layout.name === "widget" &&
        current !== undefined &&
        current === visited
      ) {
        // Intercom draws the conversation once more when the messenger closes.
        const left = current;
        void media(left);
        queueMicrotask(() => {
          logReceived(left);
          logViewed(left);
          logMessages();
        });
      }
      setCurrent(undefined);
    },
    get current() {
      return current;
    },
    draw,
    get hasFiles() {
      return withFiles.has(current ?? "");
    },
    /** The visitor changed the text in the composer. */
    input: typed.input,
    load,
    /** Report that the conversation is on the screen, and mark it as read. */
    look() {
      if (current !== undefined && current !== "new") {
        logViewed(current);
        void markRead(current);
      }
    },
    /** Report that the conversation was on the screen. */
    looked() {
      if (current !== undefined && current !== "new") {
        logViewed(current);
      }
    },
    open,
    openNew(
      text = "",
      {
        article,
        inner = false,
        skipsTopics = false,
      }: { article?: Fields; inner?: boolean; skipsTopics?: boolean } = {}
    ) {
      beside = current !== undefined && current !== "new";
      stale += 1;
      setCurrent("new");
      intro.article = article;
      chat()?.messages.clear();
      unseen = !inner;
      if (inner && beside) {
        // The visitor saw the topics when the first conversation started.
        // Only the widget reports the view again.
        const times = layout.name === "widget" ? 2 : 1;
        for (let count = times; count > 0; count -= 1) {
          logNew();
          tellIntro();
        }
      } else {
        suggestions.untell(skipsTopics);
      }
      if (inner && !beside) {
        if (!article) {
          suggestions.tell();
        }
        logMessages();
        logNew();
        suggestions.tell();
        tellIntro();
      }
      draw();
      if (text) {
        chat()?.composer.setValue(text);
      }
    },
    /** Whether a message from the page waits until the visitor gave an email address. */
    get holdsMessages() {
      return gate.reason() === "required";
    },
    logMessages,
    /** Report the view of a new conversation, also for an article over a chat. */
    logNew,
    /** Load a conversation that the visitor does not see yet. */
    async peek(id: string) {
      stale += 1;
      const view = stale;
      unseen = false;
      setCurrent(id);
      chat()?.messages.clear();
      draw();
      await load(id, undefined, true);
      if (view === stale && !signal.aborted) {
        logReceived(id);
      }
    },
    /** The visitor is back at the page. */
    present() {
      if (current && waiting.has(current) && chat()?.isOpen) {
        void markRead(current);
      }
    },
    /** Read again what was open when the messenger closed, before another view. */
    revisit(id: string, shows: boolean) {
      if (shows) {
        logReceived(id);
        logViewed(id);
        void markRead(id);
      }
      void load(id, reopenOrigin);
    },
    /** Add a message that the service pushed. */
    receive(id: string, part: Fields, uuid = "") {
      const missed = sync.misses(id, uuid, part);
      addPart(id, part);
      if (missed) {
        void load(id, "Ably NewComment missing user part", false, {
          client_assigned_uuid: uuid,
        });
      }
    },
    resume,
    send,
    sendText: (
      text: string,
      written: boolean,
      options: Omit<Partial<Outgoing>, "blocks" | "typed"> = {}
    ) => send([textBlock(text)], { ...options, typed: written }),
    /** Take one piece of an answer that the service streams. */
    stream(event: Fields) {
      if (!streams.add(event)) {
        return;
      }
      const id = idOf(event.conversationId);
      if (id === current) {
        draw();
        if (event.tokenSequenceIndex === 0) {
          const [part] = streams.parts(id).slice(-1);
          reportReply(metrics, id, {
            conversation_parts: [{ ...part, id: undefined }],
          });
        }
      }
    },
    suggest,
    suggestions,
    /** The service allowed other rules for the open conversation. */
    synced: sync.start,
    /** Show who is typing, or null for nobody. */
    setTyping(id: string, name: string | null, text?: string) {
      if (id === current) {
        chat()?.messages.setTyping(name, text);
      }
    },
  };
};

export type Thread = ReturnType<typeof createThread>;
