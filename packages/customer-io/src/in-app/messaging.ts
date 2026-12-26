import { later } from "@ownside/core/client";

import { CustomAttributes } from "./attributes.js";
import { followScheme } from "./color-scheme.js";
import { showDebugOverlay } from "./debug-overlay.js";
import { EmbedState } from "./embed-state.js";
import { Embeds } from "./embeds.js";
import { FrameMessages } from "./frame-messages.js";
import { Frames } from "./frames.js";
import { InboxPanel } from "./inbox-panel.js";
import { InboxStore } from "./inbox-store.js";
import { MessageApi } from "./message-api.js";
import { MessageBoard } from "./message-board.js";
import { MessageQueue, inboxKey } from "./message-queue.js";
import { MessageRules } from "./message-rules.js";
import { Preview, readPreviewId } from "./preview.js";
import { QueueGate } from "./queue-gate.js";
import { Session } from "./session.js";
import { StoredQueue } from "./stored-queue.js";
import type { MessagingConfig } from "./types.js";
import { Visitor } from "./visitor.js";

/** Rules about routes wait this long for the first page call. */
const routeLimit = 2000;

/** In-app messages, embedded messages and the inbox of one site. */
export class Messaging {
  readonly attributes: CustomAttributes;
  readonly board: MessageBoard;
  readonly embeds: Embeds;
  readonly inbox: InboxStore;
  readonly #gate: QueueGate;
  readonly #panel: InboxPanel;
  readonly #queue: MessageQueue;
  readonly #rules: MessageRules;
  readonly #startPreview: (id: string) => void;
  readonly session: Session;
  readonly #visitor: Visitor;
  #started = false;

  constructor(config: MessagingConfig, signal: AbortSignal) {
    const session = new Session(config, signal);
    const visitor = new Visitor(session);
    const api = new MessageApi(session, visitor);
    const gate = new QueueGate(session, visitor);
    const attributes = new CustomAttributes(session);
    const frames = new Frames(session, api, attributes);
    const embeds = new EmbedState(session);
    const stored = new StoredQueue(session, visitor);
    const parts = { api, embeds, frames, gate, queue: stored };
    const board = new MessageBoard(session, parts);
    const inbox = new InboxStore(session, { api, board, gate, visitor });
    const panel = new InboxPanel(session, inbox);
    const rules = new MessageRules(session, board, stored);
    const queue = new MessageQueue(session, {
      api,
      extendInbox: () => inbox.extend(),
      gate,
      openInbox: panel.start,
      queue: stored,
      saveInbox: (messages) => inbox.save(messages),
      visitor,
    });
    this.session = session;
    this.attributes = attributes;
    this.board = board;
    this.embeds = new Embeds(session, board, embeds);
    this.inbox = inbox;
    this.#gate = gate;
    this.#panel = panel;
    this.#queue = queue;
    this.#rules = rules;
    this.#visitor = visitor;

    session.showWaiting = rules.showWaiting;
    this.#startPreview = (id) => {
      const shared = { api, board, frames, visitor };
      session.preview = new Preview(session, shared, id);
    };
    signal.addEventListener("abort", () => board.clear(), { once: true });
    new FrameMessages(session, { ...parts, board }).listen();
    session.storage.sweep();
    followScheme(session);
    api.checkRenderer();
    const query = new URLSearchParams(location.search);
    if (query.get("cio_debug_session") === "true") {
      showDebugOverlay(session, { board, queue, stored, visitor });
    }
  }

  /** Load the messages of the visitor, and show those that belong here. */
  async start() {
    const { session } = this;
    const { config, signal } = session;
    this.#started = true;
    if (config.embedOnly) {
      return;
    }
    const previewId = readPreviewId();
    if (previewId) {
      this.#startPreview(previewId);
    }
    if (session.storage.read(inboxKey) === true) {
      void this.#panel.start();
    }
    const query = new URLSearchParams(location.search);
    if (
      config.useAnonymousSession &&
      !session.preview &&
      !query.has("ajs_uid")
    ) {
      this.#visitor.useGuest();
    }
    await this.#queue.start();
    later(signal, routeLimit, () => {
      if (!session.routeKnown) {
        session.routeKnown = true;
        void session.showWaiting();
      }
    });
    document.addEventListener(
      "visibilitychange",
      async () => {
        session.visible = document.visibilityState !== "hidden";
        if (session.visible) {
          await session.showWaiting();
        }
      },
      { signal }
    );
  }

  async setRoute(route: string) {
    const { session } = this;
    session.routeKnown = true;
    session.route = route;
    this.#rules.changePage();
    await this.board.removeLost();
    await session.showWaiting();
    session.events.dispatch("routeChanged", route);
  }

  /** A preview shows one message to one marketer, whoever is signed in. */
  get #isFixed() {
    return Boolean(this.session.config.embedOnly || this.session.preview);
  }

  async setUser(user: string) {
    if (this.#isFixed) {
      return;
    }
    if (this.#visitor.hasNamedToken) {
      // The token names the visitor. Keep this one for when it goes away.
      this.#visitor.setUser(user);
      return;
    }
    if (this.#visitor.setUser(user)) {
      this.#gate.changeUser();
      this.#queue.closeStream(true);
    }
    await this.#queue.start();
  }

  /** Before the start this only keeps the token for the first request. */
  async setUserJwt(jwt: string | null) {
    if (!this.#isFixed && this.#gate.setJwt(jwt) && this.#started) {
      this.#queue.closeStream(true);
      await this.#queue.start();
    }
  }

  async clearUser() {
    if (this.#isFixed) {
      return;
    }
    const { user } = this.#visitor;
    this.#visitor.forgetUser();
    if (this.session.config.useAnonymousSession) {
      this.#visitor.useGuest();
    }
    this.#gate.changeUser(this.#visitor.user !== user);
    this.#panel.hide();
    this.#queue.closeStream(true);
    await this.#queue.start();
  }
}
