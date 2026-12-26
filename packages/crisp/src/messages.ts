import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Sync } from "./sync.js";
import { childField, sessionOf } from "./wire.js";
import type { Wire } from "./wire.js";

export type Origin =
  | "chat"
  | "diff"
  | "history"
  | "local"
  | "network"
  | "update";
export interface Message {
  fingerprint: number;
  mine: boolean;
  origin: Origin;
  session: string;
  type: string;
  content: Value;
  timestamp: number;
  /** Everything the service sent, which storage keeps as it is. */
  raw: Fields;
  read: boolean;
  status?: "sending" | "failed";
}
interface Conversation {
  confirmed: number[];
  messages: Message[];
  unread: Set<number>;
  updated: Set<number>;
}
export interface MessageHandlers {
  onChange: (message: Message) => void;
  onReceived: (message: Message, isNew: boolean) => void;
  onRemoved: (session: string, fingerprint: number) => void;
  onSent: (message: Message) => void;
  onUnread: (session: string, count: number) => void;
}

const issued = new Set<number>();
/** The original can give messages from the same millisecond the same number. */
const newFingerprint = () => {
  let fingerprint = Number(
    `${Date.now()}${Math.ceil(Math.random() * 100)}`.padEnd(15, "0")
  );
  while (issued.has(fingerprint)) {
    fingerprint += 1;
  }
  issued.add(fingerprint);
  return fingerprint;
};

const parseMessage = (
  raw: Fields,
  session: string,
  origin: Origin
): Message | undefined => {
  const fingerprint = numberOf(raw.fingerprint);
  const type = textOf(raw.type);
  if (fingerprint === undefined || !type) {
    return;
  }
  return {
    content: raw.content,
    fingerprint,
    mine: raw.is_me === true,
    origin,
    raw,
    read: raw.read === true,
    session,
    timestamp: numberOf(raw.timestamp) ?? Date.now(),
    type,
  };
};
const localFields = new Set(["index", "origin", "read", "session_id"]);
const storedForm = (message: Message): Fields => {
  const stored = Object.fromEntries(
    Object.entries(message.raw).filter(([name]) => !localFields.has(name))
  );
  stored.content = message.content;
  if (message.read) {
    stored.read = true;
  }
  return stored;
};

/** Message delivery, receipts and unread counts for every conversation. */
export const createMessages = (
  wire: Wire,
  sync: Sync,
  handlers: MessageHandlers
) => {
  const conversations = new Map<string, Conversation>();
  const failures = new Map<number, () => void>();
  let inView: string | undefined;
  const entry = (session: string) => {
    const known = conversations.get(session) ?? {
      confirmed: [],
      messages: [],
      unread: new Set(),
      updated: new Set(),
    };
    conversations.set(session, known);
    return known;
  };
  const find = (session: string, fingerprint: Value) =>
    entry(session).messages.find((item) => item.fingerprint === fingerprint);
  const reportUnread = (session: string) =>
    handlers.onUnread(session, entry(session).unread.size);

  const save = (session: string, done?: () => void) => {
    const { messages, updated } = entry(session);
    const changed = messages.filter(({ fingerprint }) =>
      updated.has(fingerprint)
    );
    updated.clear();
    if (changed.length) {
      sync("message", changed.map(storedForm), session, done);
    } else {
      done?.();
    }
  };

  const markRead = (session: string, force = true) => {
    const { messages, unread, updated } = entry(session);
    if (!unread.size || (!force && inView !== session)) {
      return false;
    }
    wire.socket.emit("message:acknowledge:read:received", {
      fingerprints: [...unread],
      origin: "chat",
      session_id: session,
    });
    unread.clear();
    reportUnread(session);
    for (const message of messages) {
      if (!message.read && !message.mine) {
        message.read = true;
        updated.add(message.fingerprint);
      }
    }
    return true;
  };

  const confirm = (message: Message) => {
    if (message.origin === "network" || message.origin === "diff") {
      const receipt = {
        fingerprints: [message.fingerprint],
        origin: "chat",
        session_id: message.session,
      };
      wire.socket.emit("message:acknowledge:pending", receipt);
      wire.socket.emit("message:acknowledge:delivered", receipt);
    }
  };
  const settle = (fingerprint: number) => {
    failures.get(fingerprint)?.();
    failures.delete(fingerprint);
  };
  const add = (message: Message, done: () => void) => {
    const conversation = entry(message.session);
    const index = conversation.messages.findIndex(
      ({ fingerprint }) => fingerprint === message.fingerprint
    );
    const local = conversation.messages[index];
    if (local && local.status === undefined) {
      done();
      return;
    }
    if (local) {
      conversation.messages.splice(index, 1);
    }
    conversation.messages.push(message);
    conversation.messages.sort(
      (left, right) => left.timestamp - right.timestamp
    );
    markRead(message.session, false);
    conversation.updated.add(message.fingerprint);
    save(message.session, done);
  };

  const receive = (raw: Fields, origin: Origin) => {
    const message = parseMessage(raw, sessionOf(wire, raw), origin);
    if (!message) {
      return;
    }
    const { session, fingerprint } = message;
    const isNew = !find(session, fingerprint);
    entry(session).unread.add(fingerprint);
    reportUnread(session);
    add(message, () => {
      confirm(message);
      handlers.onReceived(message, isNew);
    });
  };
  const receiveSent = (raw: Fields, origin: Origin) => {
    const message = parseMessage(raw, sessionOf(wire, raw), origin);
    if (!message) {
      return;
    }
    message.mine = true;
    settle(message.fingerprint);
    add(message, () => {
      if (textOf(raw.origin) !== "chat") {
        confirm(message);
      }
      handlers.onSent(message);
    });
  };

  const fail = (session: string, fingerprint: number) => {
    settle(fingerprint);
    const message = find(session, fingerprint);
    if (message) {
      message.status = "failed";
      handlers.onChange(message);
    }
  };
  const { on } = wire.socket;
  on("message:received", (data) => receive(data, "network"));
  on("message:received:local", (data) => receive(data, "local"));
  on("message:sent", (data) => receiveSent(data, "network"));
  on("message:updated", (data) => {
    const session = sessionOf(wire, data);
    const message = find(session, data.fingerprint);
    if (message) {
      message.content = data.content;
      message.raw.edited = true;
      entry(session).updated.add(message.fingerprint);
      handlers.onChange(message);
      save(session);
    }
  });
  on("message:removed", (data) => {
    const session = sessionOf(wire, data);
    const message = find(session, data.fingerprint);
    if (!message) {
      return;
    }
    const conversation = entry(session);
    message.raw.removed = true;
    conversation.updated.add(message.fingerprint);
    save(session);
    conversation.messages = conversation.messages.filter(
      (item) => item !== message
    );
    conversation.unread.delete(message.fingerprint);
    reportUnread(session);
    handlers.onRemoved(session, message.fingerprint);
  });
  on("message:acknowledge:read:send", (data) => {
    const session = sessionOf(wire, data);
    const conversation = entry(session);
    const fingerprints = listOf(data.fingerprints);
    for (const message of conversation.messages) {
      const included =
        !fingerprints.length || fingerprints.includes(message.fingerprint);
      if (message.mine && !message.read && included) {
        message.read = true;
        conversation.updated.add(message.fingerprint);
        handlers.onChange(message);
      }
    }
    save(session);
  });
  on("message:acknowledge:read:received", (data) => {
    const session = sessionOf(wire, data);
    for (const fingerprint of listOf(data.fingerprints)) {
      entry(session).unread.delete(numberOf(fingerprint) ?? 0);
    }
    reportUnread(session);
  });
  on("message:error:rejected", (data) =>
    fail(sessionOf(wire, data), numberOf(data.fingerprint) ?? 0)
  );

  return {
    /** Change the content of a message, such as the answer to a question. */
    answer(message: Message, content: Value) {
      const { fingerprint, session } = message;
      message.content = content;
      message.raw.edited = true;
      wire.socket.emit("message:update", {
        ...childField(wire, session),
        content,
        fingerprint,
      });
      handlers.onReceived(message, false);
    },
    /** Take one message that arrived while the connection was away. */
    catchUp(session: string, message: Fields) {
      const raw: Fields = { session_id: session, ...message };
      (raw.is_me === true ? receiveSent : receive)(raw, "diff");
    },
    count: (session: string) => entry(session).messages.length,
    list: (session: string) => entry(session).messages,
    lookup: find,
    markRead(session: string) {
      if (markRead(session)) {
        save(session);
      }
    },
    remove(session: string, fingerprint: number) {
      const conversation = entry(session);
      conversation.messages = conversation.messages.filter(
        (item) => item.fingerprint !== fingerprint
      );
      handlers.onRemoved(session, fingerprint);
    },
    /** Load what the service stored, then what arrived while the page was away. */
    restore(session: string, stored: Value, missed: Value) {
      const conversation = entry(session);
      const known = listOf(stored).flatMap((item) =>
        isFields(item) ? (parseMessage(item, session, "history") ?? []) : []
      );
      conversation.messages = known.toSorted(
        (left, right) => left.timestamp - right.timestamp
      );
      conversation.unread = new Set(
        known
          .filter(({ mine, read }) => !mine && !read)
          .map(({ fingerprint }) => fingerprint)
      );
      reportUnread(session);
      for (const item of listOf(missed)) {
        const raw: Fields = { session_id: session, ...fieldsOf(item) };
        (raw.is_me === true ? receiveSent : receive)(raw, "diff");
      }
    },
    async send(
      session: string,
      type: string,
      content: Value,
      attachments: Fields[] = []
    ) {
      const fingerprint = newFingerprint();
      const timestamp = Date.now();
      const signature = wire.sign(session, fingerprint, type);
      const raw: Fields = {
        content,
        fingerprint,
        from: "user",
        origin: "chat",
        timestamp,
        type,
        ...(attachments.length > 0 && { attachments }),
        ...(signature && { signature }),
      };
      const message: Message = {
        content,
        fingerprint,
        mine: true,
        origin: "chat",
        raw,
        read: false,
        session,
        status: "sending",
        timestamp,
        type,
      };
      const conversation = entry(session);
      // Copy messages that only this page showed, so the operator can see them.
      const local: Message[] = [];
      for (const item of conversation.messages.toReversed()) {
        if (fieldsOf(item.raw.user).source !== "local") {
          break;
        }
        local.push(item);
      }
      const unsent = local.filter(
        (item) => !conversation.confirmed.includes(item.fingerprint)
      );
      for (const item of unsent) {
        conversation.confirmed.push(item.fingerprint);
        wire.socket.emit("message:received:mirror", {
          ...childField(wire, session),
          content: item.content,
          fingerprint: item.fingerprint,
          from: "operator",
          origin: "urn:crisp.im:triggers:0",
          timestamp: Date.now(),
          type: item.type,
        });
      }
      conversation.messages.push(message);
      handlers.onChange(message);
      failures.set(
        fingerprint,
        wire.scope.timeout(() => fail(session, fingerprint), 30_000)
      );
      if (unsent.length) {
        const { promise, resolve } = Promise.withResolvers<null>();
        wire.scope.timeout(() => resolve(null), 500);
        await promise;
      }
      const token = await wire.tickets.session(session);
      if (!wire.signal.aborted) {
        wire.socket.emit("message:send", {
          ...raw,
          ...childField(wire, session),
          ...(token && { ticket: { token } }),
        });
      }
    },
    /** Tell which conversation the visitor is looking at. */
    setInView(session: string | undefined) {
      inView = session;
      if (session && markRead(session, false)) {
        save(session);
      }
    },
    /** Show a message that only this page knows about. */
    show(
      session: string,
      type: string,
      content: Value,
      user: Fields,
      fingerprint = newFingerprint()
    ) {
      const raw: Fields = {
        ...childField(wire, session),
        content,
        fingerprint,
        from: "operator",
        origin: "local",
        timestamp: Date.now(),
        type,
        user,
      };
      wire.socket.emit("message:received:local", raw);
      receive({ ...raw }, "local");
    },
    thread(session: string, type: "end" | "start", text: string) {
      wire.socket.emit("message:thread", {
        ...childField(wire, session),
        type,
        ...(text && { text }),
      });
    },
    get unread() {
      return [...conversations.values()].reduce(
        (total, { unread }) => total + unread.size,
        0
      );
    },
  };
};

export type Messages = ReturnType<typeof createMessages>;
