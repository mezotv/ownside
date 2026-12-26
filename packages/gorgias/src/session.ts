import { later } from "@ownside/core/client";
import { fieldsOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Account } from "./config.js";
import type { Http } from "./http.js";
import type { KeptSession } from "./kept-session.js";
import { keys } from "./storage.js";
import type { Storage } from "./storage.js";
import { conversationIn } from "./token.js";

const timing = { active: 5000, attempts: 15, retry: 2000 };

export interface SessionOptions {
  account: Account;
  http: Http;
  kept: KeptSession;
  language: string;
  onClosed: () => void;
  onFailed: () => void;
  onMessage: (type: string, data: Value) => void;
  onOpen: () => void;
  signal: AbortSignal;
  storage: Storage;
  /** Settles once the store's choice of cookies is known, or soon after. */
  whenChosen: () => Promise<void>;
}

/** Sign in to the chat service and hold its live connection. */
export const createSession = (options: SessionOptions) => {
  const { account, http, kept, signal, storage } = options;
  let token = storage.get(keys.accessToken);
  let conversation = token ? conversationIn(token) : "";
  let returning = Boolean(token);
  let connecting = false;
  let attempts = 0;
  let socket: WebSocket | undefined;
  let cancelRetry: (() => void) | undefined;

  const authenticate = async () => {
    const url = `https://${account.socketHost}/ws/auth`;
    let recovered: string | undefined;
    if (!token) {
      await options.whenChosen();
      recovered = kept.recover();
      token = storage.get(keys.accessToken) ?? recovered ?? null;
      conversation = token ? conversationIn(token) : "";
    }
    const first = await http.send({
      ...(token && { headers: { Authorization: `Bearer ${token}` } }),
      url,
    });
    const answer =
      token && first.status === 401 ? await http.send({ url }) : first;
    if (signal.aborted) {
      return false;
    }
    if (!answer.ok || !answer.authorization) {
      return false;
    }
    const next = conversationIn(answer.authorization);
    returning = Boolean(token) && next === conversation;
    conversation = next;
    token = answer.authorization;
    if (recovered && returning) {
      kept.restore(conversation);
    }
    storage.set(keys.accessToken, token);
    return true;
  };

  const drop = () => {
    const current = socket;
    socket = undefined;
    current?.close();
  };

  const open = (credential: string) => {
    const address = new URL(`wss://${account.socketHost}/ws/`);
    address.search = new URLSearchParams({
      appKey: account.appKey,
      language: options.language,
    }).toString();
    let current: WebSocket;
    try {
      current = new WebSocket(
        address,
        // Browsers cannot send a header here, so the protocol name carries the token.
        btoa(`Bearer ${credential}`).replaceAll("=", "")
      );
    } catch {
      options.onFailed();
      return;
    }
    socket = current;
    let opened = false;
    current.addEventListener("open", () => {
      if (current !== socket) {
        return;
      }
      opened = true;
      attempts = 0;
      const lastActiveDateTime = new Date().toISOString();
      later(signal, Math.random() * timing.active, () => {
        if (current === socket) {
          current.send(
            JSON.stringify({
              data: { lastActiveDateTime },
              type: "chat-is-active",
            })
          );
        }
      });
      storage.set(keys.lastActive, lastActiveDateTime);
      options.onOpen();
    });
    current.addEventListener("message", ({ data }: MessageEvent<Value>) => {
      const frame = fieldsOf(parseValue(textOf(data)));
      const type = textOf(frame.type);
      if (type !== undefined && current === socket) {
        options.onMessage(type, frame.data);
      }
    });
    current.addEventListener("close", () => {
      if (current !== socket) {
        return;
      }
      socket = undefined;
      if (opened) {
        options.onClosed();
      }
      if (attempts >= timing.attempts) {
        options.onFailed();
        return;
      }
      attempts += 1;
      if (navigator.onLine) {
        cancelRetry = later(signal, timing.retry, () => open(credential));
      }
    });
  };

  const connect = async () => {
    if (connecting || socket || signal.aborted) {
      return;
    }
    connecting = true;
    const ready = await authenticate();
    connecting = false;
    if (signal.aborted) {
      return;
    }
    if (ready && token) {
      open(token);
    } else {
      options.onFailed();
    }
  };

  window.addEventListener(
    "online",
    () => {
      if (!socket && token && attempts > 0) {
        cancelRetry?.();
        attempts = 1;
        open(token);
      }
    },
    { signal }
  );
  signal.addEventListener("abort", drop, { once: true });

  return {
    connect,
    get connected() {
      return socket?.readyState === WebSocket.OPEN;
    },
    get conversation() {
      return conversation;
    },
    /** Forget the conversation and begin a new one. */
    reset() {
      cancelRetry?.();
      drop();
      token = null;
      conversation = "";
      returning = false;
      attempts = 0;
      void connect();
    },
    /** The visitor had this conversation before the current page view. */
    get returning() {
      return returning;
    },
    send(type: string, data: Fields) {
      if (socket?.readyState !== WebSocket.OPEN) {
        return false;
      }
      socket.send(JSON.stringify({ data, type }));
      return true;
    },
    get token() {
      return token ?? "";
    },
  };
};
export type Session = ReturnType<typeof createSession>;
