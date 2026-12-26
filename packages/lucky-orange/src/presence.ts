import { fieldsOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "./context.js";
import { randomPart } from "./ids.js";
import { createBroker } from "./mqtt.js";
import type { Broker, BrokerMessage } from "./mqtt.js";
import type { Session } from "./session.js";
import type { Visitor } from "./visitor.js";

/** Topics that end with `/#` also match everything below them. */
type Handler = (payload: Fields, message: BrokerMessage) => void;
export interface PresenceParts {
  session: Session;
  visitor: Visitor;
}

const ignore = () => {
  // Only the subscription matters, which makes the dashboard count the visitor.
};

/** Tell the dashboard that the visitor is here, and receive its messages. */
export const createPresence = (
  { bus, hosts, settings, signal }: Context,
  { session, visitor }: PresenceParts,
  secret: string
) => {
  const handlers = new Map<string, Set<Handler>>();
  let broker: Broker | undefined;
  let last: Fields | undefined;

  const presenceTopic = () => `visitor/${visitor.getVisitorId()}/presence`;
  const publish = (topic: string, payload: Fields, retained = false) =>
    broker?.publish(topic, JSON.stringify(payload), retained);
  const updatePresence = (state: string, meta: Fields = {}) =>
    publish(presenceTopic(), { meta, state }, true);
  const on = (topic: string, handler: Handler) => {
    const known = handlers.get(topic);
    if (known) {
      known.add(handler);
      return;
    }
    handlers.set(topic, new Set([handler]));
    if (broker?.isConnected) {
      broker.subscribe([topic]);
    }
  };
  const unsubscribe = (topic: string) => {
    handlers.delete(topic);
    broker?.unsubscribe(topic);
  };
  /** Another tab can say goodbye while this one is still open. */
  const onPresence = (payload: Fields) => {
    if (last && (!payload.state || payload.state === "disconnected")) {
      updatePresence(String(last.state), fieldsOf(last.meta));
    } else {
      last = payload;
    }
  };
  const onMessage = (message: BrokerMessage) => {
    const { text, topic } = message;
    const payload = parseFields(text) ?? {};
    for (const [name, known] of handlers) {
      if (
        name === topic ||
        (name.endsWith("/#") && topic.startsWith(name.slice(0, -1)))
      ) {
        for (const handler of known) {
          handler(payload, message);
        }
      }
    }
  };
  const about = () => ({ sessionId: session.getSessionId() || null });
  const connect = () => {
    if (signal.aborted) {
      return;
    }
    if (broker?.isConnected) {
      updatePresence("available", about());
      return;
    }
    const userName = visitor.getVisitorId() ?? "";
    broker?.disconnect();
    last = undefined;
    const created = createBroker({
      clientId: `visitor::${userName}::${randomPart().slice(8)}`,
      onConnect(isReconnect) {
        updatePresence("available", about());
        created.subscribe([...handlers.keys()]);
        bus.emit("Presence Connected", { isReconnect });
      },
      onLost: () => bus.emit("Presence Disconnected", null),
      onMessage,
      secret,
      signal,
      url: `wss://${hosts.realtime}/mqtt`,
      userName,
      willTopic: presenceTopic(),
    });
    broker = created;
  };
  const disconnect = () => {
    if (broker?.isConnected) {
      updatePresence("disconnected");
    }
    broker?.disconnect();
  };
  const site = `site/${settings.getSiteId()}`;
  on(presenceTopic(), onPresence);
  on(`${site}/presence`, ignore);
  if (visitor.getVisitCount() === 1) {
    on(`${site}/presence-new`, ignore);
  }
  bus.on("Session Created", connect);
  bus.on("Session Expired", disconnect);
  connect();
  return { on, publish, unsubscribe, updatePresence };
};
export type Presence = ReturnType<typeof createPresence>;
