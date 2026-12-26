import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { parseFields, textOf } from "@ownside/core/values";

import { camelize } from "../../forms/data.js";
import type { Hub } from "../context.js";
import { hubClient } from "../visitor.js";

const address =
  "wss://atlas-notifications.services.klaviyo.com/ws/customer-chat";
const pingTime = 10_000;
const silence = 30_000;
const longestPause = 10_000;
const attempts = 10;

interface Listener {
  /** The connection ended, and with it what was going on. */
  onEnd: () => void;
  /** The arguments of a tool keep the names that the service gave them. */
  onMessage: (type: string, message: Fields, raw: Fields) => void;
}

/** Hear what happens in the conversation while the visitor looks at it. */
export const openSocket = (
  hub: Hub,
  signal: AbortSignal,
  { onEnd, onMessage }: Listener
) => {
  const { token } = hub.session;
  const client = hubClient(signal);
  const protocols = token
    ? ["authenticated", token]
    : ["anonymous", hub.client.account, client ?? ""];
  if (!protocols.every(Boolean)) {
    return;
  }
  let failures = 0;
  const connect = () => {
    const socket = new WebSocket(`${address}?as=${protocols[0]}`, protocols);
    const own = new AbortController();
    let heard = performance.now();
    const listening = { signal: own.signal };
    const end = () => {
      if (own.signal.aborted) {
        return;
      }
      own.abort();
      socket.close();
      if (signal.aborted) {
        return;
      }
      onEnd();
      if (failures < attempts) {
        const pause = Math.min(2 ** failures * 1000, longestPause);
        failures += 1;
        later(signal, pause, connect);
      }
    };
    signal.addEventListener("abort", end, listening);
    socket.addEventListener(
      "open",
      () => {
        failures = 0;
        every(own.signal, pingTime, () => {
          if (performance.now() - heard > silence) {
            end();
          } else {
            socket.send(JSON.stringify({ type: "ping" }));
          }
        });
      },
      listening
    );
    socket.addEventListener(
      "message",
      ({ data }) => {
        heard = performance.now();
        const raw = parseFields(String(data));
        const type = textOf(raw?.type);
        if (raw && type) {
          onMessage(
            type,
            parseFields(JSON.stringify(camelize(raw))) ?? {},
            raw
          );
        }
      },
      listening
    );
    socket.addEventListener("close", end, listening);
    socket.addEventListener("error", end, listening);
  };
  connect();
};
