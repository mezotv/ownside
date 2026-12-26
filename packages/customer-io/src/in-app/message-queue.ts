import { fieldsOf, isNumber, parseFields } from "@ownside/analytics-js/values";
import { every } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";

import type { MessageApi, MessageReply } from "./message-api.js";
import { minute } from "./message-storage.js";
import type { QueueGate } from "./queue-gate.js";
import type { Session } from "./session.js";
import type { StoredQueue } from "./stored-queue.js";
import type { InAppMessage, InboxMessage } from "./types.js";
import { nextPullKey } from "./visitor.js";
import type { Visitor } from "./visitor.js";

const streamsKey = "gist.web.userQueueUseSSE";
const activeKey = "gist.web.activeSSEConnection";
const sessionKey = "gist.web.sessionId";
export const inboxKey = "gist.web.inbox.enabled";
const longestInterval = 600;

interface QueueData {
  inAppMessages?: InAppMessage[];
  inboxMessages?: InboxMessage[];
}
export interface QueueParts {
  api: MessageApi;
  gate: QueueGate;
  /** Show the inbox button once the account turns it on. */
  openInbox: () => Promise<void>;
  queue: StoredQueue;
  saveInbox: (messages: InboxMessage[]) => Promise<void>;
  extendInbox: () => Promise<boolean>;
  visitor: Visitor;
}

const readList = <Item>(event: MessageEvent<string>): Item[] => {
  const parsed: Item[] = JSON.parse(event.data);
  return Array.isArray(parsed) ? parsed : [];
};
const isReceived = (reply: MessageReply) =>
  reply.status >= 200 && reply.status < 400;

/** Loads the messages that wait for a visitor, by polling or from a stream. */
export class MessageQueue {
  readonly #id = randomId();
  readonly #parts: QueueParts;
  readonly #session: Session;
  #heartbeat = 30;
  /** Seconds until the next poll. The server can change it. */
  interval = longestInterval;
  #loading = false;
  #running = false;
  #stream: EventSource | undefined;
  /** A poll filled the queue since this stream opened. */
  #streamIsCurrent = false;
  /** How often the stream replaced a list while a poll was on its way. */
  readonly #updates = { inbox: 0, queue: 0 };

  constructor(session: Session, parts: QueueParts) {
    this.#session = session;
    this.#parts = parts;
    session.signal.addEventListener("abort", () => this.closeStream(true), {
      once: true,
    });
  }

  get usesStream() {
    return this.#session.storage.read(streamsKey) === true;
  }

  /** Another tab can hold the stream for all of them. */
  get #ownsStream() {
    return this.#session.storage.read(activeKey) === this.#id;
  }

  async start() {
    if (this.#running) {
      await this.#session.showWaiting();
    } else if (this.#parts.visitor.user) {
      this.#running = true;
      every(this.#session.signal, 1000, () => this.#check());
      void this.#check();
    }
  }

  async #check() {
    if (this.#session.storage.read(activeKey) !== null) {
      if (!this.#ownsStream) {
        this.closeStream();
      }
      await this.#session.showWaiting();
      return;
    }
    this.closeStream();
    const streams = this.usesStream && !this.#parts.visitor.isAnonymous;
    await (streams ? this.#openStream() : this.#poll());
  }

  #flagStream(usesStream: boolean) {
    this.#session.storage.write(streamsKey, usesStream, minute);
  }

  #keepStream() {
    this.#session.storage.write(
      activeKey,
      this.#id,
      (this.#heartbeat + 5) * 1000
    );
  }

  closeStream(releases = false) {
    if (releases) {
      this.#session.storage.remove(activeKey);
    }
    if (releases || this.#ownsStream) {
      this.#flagStream(false);
    }
    this.#stream?.close();
    this.#stream = undefined;
  }

  get #sessionId() {
    const { storage } = this.#session;
    const id = storage.read<string>(sessionKey) ?? randomId();
    storage.write(sessionKey, id, 30 * minute);
    return id;
  }

  async #openStream() {
    const { api, queue, saveInbox, visitor } = this.#parts;
    const address = api.stream(this.#sessionId);
    if (!address) {
      await this.#poll();
      return;
    }
    const stream = new EventSource(address);
    this.#stream = stream;
    this.#streamIsCurrent = false;
    this.#keepStream();
    const { user } = visitor;
    const listen = (
      name: string,
      receive: (event: MessageEvent<string>) => Promise<void> | void
    ) => {
      stream.addEventListener(name, async (event: MessageEvent<string>) => {
        if (visitor.user !== user) {
          this.closeStream(this.#ownsStream);
          return;
        }
        try {
          await receive(event);
        } catch (error) {
          this.#session.log(`Stream event ${name} failed: ${String(error)}`);
          if (name === "messages") {
            this.closeStream();
          }
        }
      });
    };
    listen("connected", async ({ data }) => {
      this.#flagStream(true);
      const heartbeat = parseFields(data)?.heartbeat;
      if (isNumber(heartbeat) && heartbeat > 0) {
        this.#heartbeat = heartbeat;
      }
      this.#keepStream();
      this.#session.storage.remove(nextPullKey);
      await this.#poll();
    });
    listen("messages", async (event) => {
      const messages = readList<InAppMessage>(event);
      this.#updates.queue += 1;
      await Promise.all([
        queue.saveMessages(messages),
        queue.saveBroadcasts(messages),
      ]);
      await this.#session.showWaiting();
    });
    listen("inbox_messages", async (event) => {
      const messages = readList<InboxMessage>(event);
      this.#updates.inbox += 1;
      await saveInbox(messages);
    });
    listen("heartbeat", async () => {
      this.#keepStream();
      this.#flagStream(true);
      if (!(this.#streamIsCurrent && (await this.#extend()))) {
        await this.#poll();
      }
    });
    stream.addEventListener("error", () => this.closeStream());
  }

  async #extend() {
    const [messages, inbox] = await Promise.all([
      this.#parts.queue.extend(),
      this.#parts.extendInbox(),
    ]);
    return messages && inbox;
  }

  async #poll() {
    const { gate, queue, saveInbox, visitor } = this.#parts;
    const session = this.#session;
    if (!visitor.user || !session.visible || !gate.isOpen(this.interval)) {
      return;
    }
    const stream = this.#stream;
    const before = { ...this.#updates };
    const reply = await this.#fetch();
    if (!reply || session.signal.aborted) {
      return;
    }
    if (reply.status === 200 || reply.status === 204) {
      // SAFETY: The message service sends these lists, and an empty reply has none.
      const data = fieldsOf(reply.data) as QueueData;
      const { inAppMessages = [], inboxMessages = [] } = data;
      if (this.#updates.queue === before.queue) {
        await queue.saveMessages(inAppMessages);
      }
      await queue.saveBroadcasts(inAppMessages);
      if (this.#updates.inbox === before.inbox) {
        await saveInbox(inboxMessages);
      }
    } else if (reply.status === 304) {
      await this.#extend();
    }
    if ([200, 204, 304].includes(reply.status)) {
      if (this.#stream === stream) {
        this.#streamIsCurrent = true;
      } else if (this.#stream) {
        session.storage.remove(nextPullKey);
      }
    }
    await session.showWaiting();
  }

  async #fetch() {
    if (this.#loading) {
      return;
    }
    this.#loading = true;
    const { api, gate, visitor } = this.#parts;
    const { storage } = this.#session;
    const used = visitor.credentials;
    gate.begin();
    const reply = (await api.send(
      `/api/v4/users?sessionId=${this.#sessionId}`,
      {
        body: {},
        headers: {
          "Content-Language":
            storage.read<string>("gist.web.userLocale") ?? navigator.language,
          "X-Gist-User-Anonymous": String(visitor.isAnonymous),
        },
        method: "POST",
      }
    )) ?? { headers: new Headers(), status: 0 };
    this.#loading = false;
    if (this.#session.signal.aborted || this.#userChanged(used.user)) {
      return;
    }
    if (used.jwt !== visitor.jwt && !isReceived(reply)) {
      return;
    }
    if (!gate.isRejected(reply, used)) {
      this.#schedule(reply.headers);
    }
    if (isReceived(reply)) {
      gate.accepted();
    }
    this.#flagStream(
      reply.headers.get("x-cio-use-sse")?.toLowerCase() === "true"
    );
    await this.#readInboxFlag(reply.headers);
    return this.#userChanged(used.user) ? undefined : reply;
  }

  #userChanged(user: string | null) {
    const changed = user !== this.#parts.visitor.user;
    if (changed) {
      this.#session.storage.remove(nextPullKey);
    }
    return changed;
  }

  #schedule(headers: Headers) {
    const wanted = Number(headers.get("x-gist-queue-polling-interval"));
    this.interval =
      wanted > 0 ? wanted : Math.min(2 * this.interval, longestInterval);
    this.#session.storage.write(
      nextPullKey,
      this.interval,
      this.interval * 1000
    );
  }

  async #readInboxFlag(headers: Headers) {
    const flag = headers.get("x-cio-inbox-enabled")?.toLowerCase();
    if (flag === undefined) {
      return;
    }
    this.#session.storage.write(inboxKey, flag === "true", 60 * minute);
    if (flag === "true") {
      await this.#parts.openInbox();
    }
  }
}
