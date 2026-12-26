import type { Value } from "@ownside/analytics-js/values";

import { isDelivered } from "./message-api.js";
import type { MessageApi } from "./message-api.js";
import type { MessageBoard } from "./message-board.js";
import { minute } from "./message-storage.js";
import type { QueueGate } from "./queue-gate.js";
import type { Session } from "./session.js";
import type { InboxMessage } from "./types.js";
import type { Visitor } from "./visitor.js";

const lifetime = 60 * minute;
const looks = {
  branding: { key: "gist.web.branding", lifetime: 10 * minute },
  templates: { key: "gist.web.templates", lifetime: 60 * minute },
};

interface StoreParts {
  api: MessageApi;
  board: MessageBoard;
  gate: QueueGate;
  visitor: Visitor;
}

/** The messages that stay in the inbox of a visitor until they delete them. */
export class InboxStore {
  readonly #parts: StoreParts;
  readonly #session: Session;

  constructor(session: Session, parts: StoreParts) {
    this.#session = session;
    this.#parts = parts;
  }

  get #key() {
    return this.#parts.visitor.key("gist.web.inbox.messages");
  }

  async save(messages: InboxMessage[]) {
    const key = await this.#key;
    if (key) {
      this.#session.storage.write(key, messages, lifetime);
      this.#session.events.dispatch("messageInboxUpdated", messages);
    }
  }

  async extend() {
    return this.#session.storage.extend(await this.#key, lifetime);
  }

  async list() {
    const stored = this.#session.storage.read<InboxMessage[]>(await this.#key);
    const now = new Date();
    return (stored ?? []).filter(
      ({ expiry }) => !expiry || new Date(expiry) > now
    );
  }

  async setOpened(queueId: string, opened: boolean) {
    const reply = await this.#parts.gate.watch(() =>
      this.#parts.api.send(`/api/v1/messages/${queueId}`, {
        body: { opened },
        method: "PATCH",
      })
    );
    if (!isDelivered(reply)) {
      throw new Error(
        `Failed to mark inbox message opened: ${reply?.status ?? 0}`
      );
    }
    const stored = await this.list();
    const messages = stored.map((entry) =>
      entry.queueId === queueId ? { ...entry, opened } : entry
    );
    this.#session.storage.write(await this.#key, messages, lifetime);
    const message = messages.find((entry) => entry.queueId === queueId);
    if (message) {
      this.#session.events.dispatch("inboxMessageAction", {
        action: opened ? "opened" : "unopened",
        message,
      });
    }
    this.#session.events.dispatch("messageInboxUpdated", messages);
  }

  async remove(queueId: string) {
    const messages = await this.list();
    const message = messages.find((entry) => entry.queueId === queueId);
    const kept = messages.filter((entry) => entry !== message);
    this.#session.storage.write(await this.#key, kept, lifetime);
    if (message) {
      this.#session.events.dispatch("inboxMessageAction", {
        action: "dismissed",
        message,
      });
    }
    this.#session.events.dispatch("messageInboxUpdated", kept);
    await this.#parts.board.logQueueView(queueId);
  }

  readLook<Look extends Value>(name: keyof typeof looks) {
    return this.#session.storage.read<Look>(looks[name].key);
  }

  /** Load the colors and layouts of the account, unless they are stored. */
  async loadLooks() {
    await Promise.all(
      Object.entries(looks).map(async ([name, look]) => {
        if (this.#session.storage.read(look.key) !== null) {
          return;
        }
        const reply = await this.#parts.api.send(`/api/v1/${name}`);
        if (reply && isDelivered(reply)) {
          this.#session.storage.write(look.key, reply.data, look.lifetime);
        }
      })
    );
  }
}
