import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { protocol } from "./connection.js";
import type { Connection, ConnectionOptions } from "./connection.js";

// Actions of the Ably protocol.
const action = {
  connected: 4,
  disconnected: 6,
  error: 9,
  heartbeat: 0,
} as const;
const longestSend = 15_000;
const longestPoll = 90_000;

/**
 * Talk to the service over HTTP, where a network blocks WebSockets. One request waits for
 * messages at all times. Outgoing messages go one request at a time.
 */
export const openPolling = (options: ConnectionOptions): Connection => {
  const { host, onFrame, onLost, token } = options;
  const life = new AbortController();
  let key = "";
  let hasEnded = false;
  let isSending = false;
  let waiting: Fields[] = [];

  const addressOf = (path: string, more: Record<string, string> = {}) => {
    const query = new URLSearchParams({
      access_token: token(),
      ...more,
      rnd: crypto.randomUUID(),
    });
    return `https://${host}/comet/${path}?${query}`;
  };
  const receive = (frames: Fields[]) => {
    for (const frame of frames) {
      if (life.signal.aborted) {
        return;
      }
      if (frame.action === action.connected) {
        key =
          textOf(frame.connectionKey) ??
          textOf(fieldsOf(frame.connectionDetails).connectionKey) ??
          "";
      }
      // The error of one channel does not end the connection.
      if (
        (frame.action === action.disconnected ||
          frame.action === action.error) &&
        !textOf(frame.channel)
      ) {
        hasEnded = true;
      }
      onFrame(frame);
    }
  };
  /** Every answer can carry messages, also the answer to a sent message. */
  const exchange = async (address: string, limit: number, body?: string) => {
    const response = await fetch(address, {
      ...(body && { body, method: "POST" }),
      headers: {
        accept: "application/json",
        ...(body && { "content-type": "application/json" }),
      },
      signal: AbortSignal.any([life.signal, AbortSignal.timeout(limit)]),
    });
    const answer = parseValue(await response.text());
    const { error } = fieldsOf(answer);
    if (numberOf(fieldsOf(error).code)) {
      receive([{ action: action.disconnected, error }]);
    } else if (response.ok || Array.isArray(answer)) {
      receive(listOf(answer).map(fieldsOf));
    } else {
      throw new Error(`The chat connection failed (${response.status})`);
    }
  };
  const lose = () => {
    if (!life.signal.aborted) {
      life.abort();
      onLost();
    }
  };
  const poll = async (): Promise<void> => {
    if (hasEnded || life.signal.aborted) {
      return;
    }
    if (!key) {
      throw new Error("The chat connection has no key");
    }
    await exchange(addressOf(`${key}/recv`), longestPoll);
    // An answer without messages also shows that the service is there.
    receive([{ action: action.heartbeat }]);
    await poll();
  };
  const start = async () => {
    await exchange(
      addressOf("connect", { stream: "false", ...protocol }),
      longestPoll
    );
    await poll();
  };
  const flush = async () => {
    if (isSending || hasEnded || !key || waiting.length === 0) {
      return;
    }
    isSending = true;
    const body = JSON.stringify(waiting);
    waiting = [];
    await exchange(addressOf(`${key}/send`), longestSend, body);
    isSending = false;
    await flush();
  };

  void quietly(start(), lose);
  return {
    close: () => life.abort(),
    leave() {
      if (key && !options.signal.aborted) {
        void quietly(fetch(addressOf(`${key}/close`), { keepalive: true }));
      }
    },
    send(frame) {
      waiting.push(frame);
      void quietly(flush(), lose);
    },
  };
};
