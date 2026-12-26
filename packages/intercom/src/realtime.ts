import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { setConnection } from "./data.js";
import type { Services } from "./services.js";

/** Presence and heartbeat times of the Nexus protocol, in milliseconds. */
const timing = {
  maximum: 300_000,
  minimum: 2000,
  ping: 45_000,
  pong: 10_000,
  presence: 120_000,
};
const version = "0.21.4";

export type RealtimeHandler = (name: string, data: Fields) => void;

const addressOf = (endpoint: string) => {
  if (!URL.canParse(endpoint)) {
    return;
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:" && url.protocol !== "wss:") {
    return;
  }
  url.protocol = "wss:";
  url.searchParams.set("X-Nexus-New-Client", "true");
  url.searchParams.set("X-Nexus-Version", version);
  url.searchParams.set("user_role", "visitor");
  return url;
};

/** Keep one socket per endpoint open, and pass its events on. */
export const connectNexus = (
  { data, session, signal }: Services,
  endpoints: readonly string[],
  onEvent: RealtimeHandler
) => {
  let known = [...endpoints];
  const sockets = new Set<WebSocket>();

  const open = (endpoint: string, index: number, attempt: number) => {
    const url = addressOf(endpoint);
    if (!url || signal.aborted) {
      return;
    }
    const connection = new AbortController();
    const lifetime = AbortSignal.any([signal, connection.signal]);
    const socket = new WebSocket(url);
    let connected = false;
    sockets.add(socket);
    let cancel: (() => void) | undefined;

    const publish = (event: Fields) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(event));
      }
    };
    const retry = async (tries: number) => {
      const answer = await session.read("/nexus_config");
      const fresh = listOf(answer?.endpoints).filter(isText);
      if (fresh.length) {
        known = fresh;
      }
      open(known[index] ?? known[0] ?? endpoint, index, tries);
    };
    const lost = () => {
      if (connection.signal.aborted) {
        return;
      }
      connection.abort();
      sockets.delete(socket);
      socket.close();
      setConnection(data, "nexus", "disconnected");
      const tries = connected ? 0 : attempt;
      const delay = Math.min(timing.minimum * 2 ** tries, timing.maximum);
      later(signal, delay * (0.5 + Math.random() * 2), () => {
        void retry(tries + 1);
      });
    };
    const watch = () => {
      cancel?.();
      cancel = later(lifetime, timing.ping, () => {
        const now = Date.now();
        publish({
          eventData: { endpoint, sendTime: now },
          eventGuid: String(now),
          eventName: "nx.Ping",
        });
        cancel = later(lifetime, timing.pong, lost);
      });
    };
    const announce = () => {
      if (document.visibilityState === "visible") {
        publish({ eventName: "nx.UserPresence" });
      }
      later(lifetime, timing.presence, announce);
    };

    socket.addEventListener(
      "open",
      () => {
        connected = true;
        setConnection(data, "nexus", "connected");
        // Intercom subscribes once for the page and once for the connection.
        publish({ eventName: "nx.Subscribe", "nx.Topics": ["*"] });
        publish({ eventName: "nx.Subscribe", "nx.Topics": ["*"] });
        announce();
        watch();
      },
      { signal: lifetime }
    );
    socket.addEventListener(
      "message",
      ({ data: frame }: MessageEvent<Value>) => {
        watch();
        const event = parseFields(textOf(frame));
        const name = textOf(event?.eventName);
        if (event && name) {
          session.witness({
            direction: "receive",
            name,
            source: "nexus",
            value: event.eventData,
          });
          onEvent(name, fieldsOf(event.eventData));
        }
      },
      { signal: lifetime }
    );
    socket.addEventListener("close", lost, { signal: lifetime });
    window.addEventListener("offline", lost, { signal: lifetime });
    signal.addEventListener("abort", () => socket.close(), {
      once: true,
      signal: connection.signal,
    });
  };

  for (const [index, endpoint] of known.entries()) {
    open(endpoint, index, 0);
  }
  /** Tell the workspace about something in a conversation. */
  return (name: string, event: Fields) => {
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const frame = JSON.stringify({
      eventName: name,
      eventData: event,
      "nx.Topics": [`conversation/${textOf(event.conversationId) ?? "new"}`],
      eventGuid: crypto.randomUUID(),
    });
    session.witness({ direction: "send", name, source: "nexus", value: event });
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(frame);
      }
    }
  };
};
