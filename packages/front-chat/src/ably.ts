import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { realtimeOf, second } from "./wire.js";

/** Numbers of the Ably messages that this connection uses. */
const actions = {
  attach: 10,
  attached: 11,
  auth: 17,
  close: 7,
  closed: 8,
  connected: 4,
  disconnected: 6,
  error: 9,
  message: 15,
  presence: 14,
};
const enter = 2;
const agent = "ably-js/1.2.50 browser";
const retryDelay = 15 * second;
const idleMargin = 10 * second;

interface Place {
  /** Ask the service for a token that opens the channel. */
  authorize: (channel: string) => Promise<string | undefined>;
  conversation: string;
  onClose: () => void;
  onEvent: (name: string, data: Fields) => void;
  onOpen: () => void;
  region: string;
  signal: AbortSignal;
  user: string;
}
export interface Realtime {
  close: () => void;
  publish: (name: string, data: Fields) => void;
}

/** Listen on the channel of a conversation, and reconnect until it is closed. */
export const connectAbly = (place: Place): Realtime => {
  const channel = `presence-chat-conversation-${place.conversation}`;
  const closing = new AbortController();
  const signal = AbortSignal.any([place.signal, closing.signal]);
  let current: WebSocket | undefined;
  let attached = false;
  let serial = 0;
  const send = (frame: Fields) => {
    if (current?.readyState === WebSocket.OPEN) {
      current.send(JSON.stringify(frame));
    }
  };
  const open = (token: string) => {
    const url = new URL(realtimeOf(place.region));
    url.search = new URLSearchParams({
      access_token: token,
      agent,
      format: "json",
      heartbeats: "true",
      v: "2",
    }).toString();
    const socket = new WebSocket(url);
    const connection = new AbortController();
    const lifetime = AbortSignal.any([signal, connection.signal]);
    current = socket;
    serial = 0;
    let idle = retryDelay;
    let cancel: (() => void) | undefined;
    const lost = () => {
      if (connection.signal.aborted) {
        return;
      }
      connection.abort();
      attached = false;
      socket.close();
      if (!signal.aborted) {
        place.onClose();
        later(signal, retryDelay * (0.8 + Math.random() * 0.4), () => {
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          void connect();
        });
      }
    };
    const watch = () => {
      cancel?.();
      cancel = later(lifetime, idle + idleMargin, lost);
    };
    const renew = async () => {
      const accessToken = await place.authorize(channel);
      if (accessToken && !lifetime.aborted) {
        send({ action: actions.auth, auth: { accessToken } });
      }
    };
    const receive = (item: Value) => {
      const { data, name } = fieldsOf(item);
      place.onEvent(
        textOf(name) ?? "",
        isText(data) ? (parseFields(data) ?? {}) : fieldsOf(data)
      );
    };
    const handle = (frame: Fields) => {
      switch (frame.action) {
        case actions.connected: {
          idle =
            numberOf(fieldsOf(frame.connectionDetails).maxIdleInterval) ?? idle;
          send({ action: actions.attach, channel });
          break;
        }
        case actions.attached: {
          if (!attached) {
            attached = true;
            send({
              action: actions.presence,
              channel,
              msgSerial: serial,
              presence: [
                {
                  action: enter,
                  data: JSON.stringify({ userId: place.user }),
                  encoding: "json",
                },
              ],
            });
            serial += 1;
            place.onOpen();
          }
          break;
        }
        case actions.message: {
          for (const item of listOf(frame.messages)) {
            receive(item);
          }
          break;
        }
        case actions.auth: {
          void renew();
          break;
        }
        case actions.closed:
        case actions.disconnected: {
          lost();
          break;
        }
        case actions.error: {
          // An error about one channel leaves the connection open.
          if (!frame.channel) {
            lost();
          }
          break;
        }
        default: {
          break;
        }
      }
    };
    watch();
    socket.addEventListener(
      "message",
      ({ data }: MessageEvent<Value>) => {
        handle(parseFields(textOf(data)) ?? {});
        watch();
      },
      { signal: lifetime }
    );
    socket.addEventListener("close", lost, { signal: lifetime });
  };
  const connect = async () => {
    const token = await place.authorize(channel);
    if (signal.aborted) {
      return;
    }
    if (token) {
      open(token);
    } else {
      place.onClose();
      later(signal, retryDelay, () => {
        void connect();
      });
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      send({ action: actions.close });
      current?.close();
    },
    { once: true }
  );
  void connect();
  return {
    close: () => closing.abort(),
    publish(name, data) {
      if (!attached) {
        return;
      }
      send({
        action: actions.message,
        channel,
        messages: [{ data: JSON.stringify(data), encoding: "json", name }],
        msgSerial: serial,
      });
      serial += 1;
    },
  };
};
