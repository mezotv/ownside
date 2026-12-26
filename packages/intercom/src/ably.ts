import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { rowsOf, setConnection } from "./data.js";
import type { RealtimeHandler } from "./realtime.js";
import type { Services } from "./services.js";

/** Numbers of the Ably messages that this connection uses. */
const actions = {
  attach: 10,
  auth: 17,
  closed: 8,
  connected: 4,
  disconnected: 6,
  error: 9,
  message: 15,
};
const agent = "ably-js/2.15.0 browser";
const retryDelay = 15_000;
const idleMargin = 10_000;

/** Listen on the channel that Intercom gives to an open messenger. */
export const connectAbly = (
  { data, session }: Services,
  signal: AbortSignal,
  onEvent: RealtimeHandler,
  onUnknown: () => void
) => {
  /** The service forgets visitors who leave no message for a long time. */
  const permit = () =>
    session.read(
      "/rtm/authorize",
      {},
      {
        onFailure(refused) {
          if (
            refused?.status === 404 &&
            refused.text?.includes("Lead Not Found")
          ) {
            onUnknown();
          }
        },
      }
    );
  const again = (delay = retryDelay) => {
    later(signal, delay * (0.8 + Math.random() * 0.4), () => {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void connect();
    });
  };
  const receive = (message: Fields) => {
    const { data: content } = message;
    const body = isText(content)
      ? fieldsOf(parseValue(content))
      : fieldsOf(content);
    const name = textOf(message.name) ?? "";
    session.witness({
      direction: "receive",
      name,
      source: "ably",
      value: body.eventData,
    });
    onEvent(name, fieldsOf(body.eventData));
  };
  const open = (host: string, channel: string, token: string) => {
    const url = new URL(`wss://${host}/`);
    url.search = new URLSearchParams({
      access_token: token,
      agent,
      format: "json",
      heartbeats: "true",
      v: "4",
    }).toString();
    const connection = new AbortController();
    const lifetime = AbortSignal.any([signal, connection.signal]);
    const socket = new WebSocket(url);
    let idle = retryDelay;
    let cancel: (() => void) | undefined;
    const lost = () => {
      if (!connection.signal.aborted) {
        connection.abort();
        socket.close();
        setConnection(data, "ably", "disconnected");
        again();
      }
    };
    const watch = () => {
      cancel?.();
      cancel = later(lifetime, idle + idleMargin, lost);
    };
    watch();
    const authorize = async () => {
      const answer = await permit();
      const accessToken = textOf(answer?.token);
      if (accessToken && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({ action: actions.auth, auth: { accessToken } })
        );
      }
    };
    socket.addEventListener(
      "message",
      ({ data: frame }: MessageEvent<Value>) => {
        const message = parseFields(textOf(frame)) ?? {};
        switch (message.action) {
          case actions.connected: {
            idle =
              numberOf(fieldsOf(message.connectionDetails).maxIdleInterval) ??
              idle;
            setConnection(data, "ably", "connected");
            socket.send(JSON.stringify({ action: actions.attach, channel }));
            break;
          }
          case actions.message: {
            for (const item of rowsOf(message.messages)) {
              receive(item);
            }
            break;
          }
          case actions.auth: {
            void authorize();
            break;
          }
          case actions.closed:
          case actions.disconnected: {
            lost();
            break;
          }
          case actions.error: {
            // An error about one channel leaves the connection open.
            if (!message.channel) {
              lost();
            }
            break;
          }
          default: {
            break;
          }
        }
        watch();
      },
      { signal: lifetime }
    );
    socket.addEventListener("close", lost, { signal: lifetime });
    signal.addEventListener("abort", () => socket.close(), {
      once: true,
      signal: connection.signal,
    });
  };
  const connect = async () => {
    const place = await session.read(
      "/rtm/connect",
      {},
      { retryMissing: true }
    );
    const host = textOf(rowsOf(place?.endpoints)[0]?.endpoint);
    const channel = textOf(place?.channel);
    if (!host || !channel || signal.aborted) {
      return;
    }
    const permission = await permit();
    const token = textOf(permission?.token);
    if (token && !signal.aborted) {
      open(host, channel, token);
    }
  };
  void connect();
};
