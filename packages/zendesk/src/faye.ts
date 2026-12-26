import { pause, quietly } from "@ownside/core/async";
import { every, later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { bodyOf } from "./wire.js";

const transports = [
  "websocket",
  "eventsource",
  "long-polling",
  "cross-origin-long-polling",
  "callback-polling",
];
const retryDelay = 15_000;
const offlineDelay = 5000;
const retryLimit = 5;
const answerLimit = 30_000;

/** Reason to end the line when the visitor leaves. The service is told. */
export const farewell = "The visitor left";

export type LineState = "connected" | "reconnecting" | "failed";
export interface FayeSetup {
  /** Address of the service, without a protocol for the socket. */
  endpoint: string;
  channel: string;
  /** Proof of who is listening. Read again for every subscription. */
  ext: () => Fields;
  /** Get a new token after the service refused the last one. */
  renew: () => Promise<void>;
  signal: AbortSignal;
  onEvent: (event: Fields) => void;
  onState: (state: LineState) => void;
  /** The service forgot this listener, so messages may be missing. */
  onGap: () => void;
}

const padding = /^(?:\/\*\*\/)?\w+\((?<body>[\s\S]*)\);?\s*$/u;
/** The service wraps its answer in a function call. Only the data is read. */
export const unwrap = (text: string): Fields[] =>
  listOf(parseValue(padding.exec(text)?.groups?.body ?? text)).filter(isFields);

const eventsOf = (data: Value) => {
  const { events } = fieldsOf(data);
  return listOf(events).filter(isFields);
};

const refused = (messages: readonly Fields[]) =>
  messages.some(
    ({ channel, error, successful }) =>
      channel === "/meta/subscribe" &&
      successful === false &&
      /401|403|auth/iu.test(textOf(error) ?? "")
  );

const lost = (messages: readonly Fields[]) =>
  messages.some(
    ({ advice, channel, successful }) =>
      channel === "/meta/connect" &&
      successful === false &&
      fieldsOf(advice).reconnect === "handshake"
  );

/** Listen on the service's Bayeux channel. The signal closes the line. */
export const openFaye = (setup: FayeSetup) => {
  const { endpoint, signal } = setup;
  let count = 0;
  let calls = 0;
  let clientId = "";
  let attempts = 0;
  let known = false;
  let socket: WebSocket | undefined;
  let stopPing: (() => void) | undefined;
  const nextId = () => {
    count += 1;
    return count.toString(36);
  };

  /** Ask with a plain request, as before a socket is open. */
  const ask = async (messages: Fields[]) => {
    calls += 1;
    const url = new URL(endpoint);
    url.searchParams.set("message", JSON.stringify(messages));
    url.searchParams.set("jsonp", `__jsonp${calls}__`);
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(answerLimit)]),
    });
    if (!response.ok) {
      throw new Error(`The realtime service answered ${response.status}`);
    }
    return unwrap(await bodyOf(response, signal));
  };
  const subscription = () =>
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    ({
      channel: "/meta/subscribe",
      clientId,
      subscription: setup.channel,
      id: nextId(),
      ext: setup.ext(),
    });
  const connection = (kind: string, advice?: Fields) => ({
    channel: "/meta/connect",
    clientId,
    connectionType: kind,
    id: nextId(),
    ...(advice && { advice }),
  });
  const deliver = (messages: readonly Fields[]) => {
    for (const { channel, data } of messages) {
      if (channel === setup.channel) {
        for (const event of eventsOf(data)) {
          setup.onEvent(event);
        }
      }
    }
  };

  const hangUp = () => {
    stopPing?.();
    stopPing = undefined;
    const current = socket;
    socket = undefined;
    current?.close();
  };
  const lines = {
    connect(advice: Value) {
      const url = new URL(endpoint);
      url.protocol = "wss:";
      const line = new WebSocket(url);
      socket = line;
      const send = (messages: Fields[]) => line.send(JSON.stringify(messages));
      const hold = numberOf(fieldsOf(advice).timeout) ?? 45_000;
      const guard = later(signal, answerLimit, () => line.close());
      const listeners = new AbortController();
      line.addEventListener(
        "open",
        () => {
          guard();
          attempts = 0;
          setup.onState("connected");
          send([connection("websocket")]);
          // An empty list keeps proxies from closing a quiet line.
          stopPing = every(signal, hold / 2, () => line.send("[]"));
        },
        { signal: listeners.signal }
      );
      line.addEventListener(
        "message",
        ({ data }: MessageEvent<string>) => {
          const messages = listOf(parseValue(data)).filter(isFields);
          deliver(messages);
          if (lost(messages)) {
            line.close();
            return;
          }
          if (messages.some(({ channel }) => channel === "/meta/connect")) {
            send([connection("websocket")]);
          }
        },
        { signal: listeners.signal }
      );
      line.addEventListener(
        "close",
        () => {
          guard();
          listeners.abort();
          if (socket === line) {
            void quietly(lines.retry());
          }
        },
        { signal: listeners.signal }
      );
    },
    async retry(): Promise<void> {
      hangUp();
      if (signal.aborted) {
        return;
      }
      attempts += 1;
      if (attempts > retryLimit) {
        setup.onState("failed");
        return;
      }
      setup.onState("reconnecting");
      const extra = 3000 * Math.random() * Math.min(attempts - 1, 1);
      await pause(
        signal,
        navigator.onLine === false ? offlineDelay : retryDelay + extra
      );
      await lines.start();
    },
    async start(): Promise<void> {
      try {
        const [greeting] = await ask([
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          {
            channel: "/meta/handshake",
            version: "1.0",
            supportedConnectionTypes: transports,
            id: nextId(),
          },
        ]);
        clientId = textOf(greeting?.clientId) ?? "";
        if (!clientId || greeting?.successful === false) {
          throw new Error("The realtime service refused the handshake");
        }
        let answers = await ask([
          connection("callback-polling", { timeout: 0 }),
          subscription(),
        ]);
        if (refused(answers)) {
          await setup.renew();
          answers = await ask([subscription()]);
          if (refused(answers)) {
            throw new Error("The realtime service refused the visitor");
          }
        }
        signal.throwIfAborted();
        deliver(answers);
        if (known) {
          setup.onGap();
        }
        known = true;
        lines.connect(greeting?.advice);
      } catch {
        await quietly(lines.retry());
      }
    },
  };
  signal.addEventListener(
    "abort",
    () => {
      if (signal.reason === farewell && socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify([
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            {
              channel: "/meta/unsubscribe",
              clientId,
              subscription: setup.channel,
              id: nextId(),
            },
          ])
        );
      }
      hangUp();
    },
    { once: true }
  );
  void quietly(lines.start());
  return {
    /** Try again after the attempts ran out. */
    reconnect() {
      attempts = 0;
      hangUp();
      void quietly(lines.start());
    },
  };
};
export type Faye = ReturnType<typeof openFaye>;
