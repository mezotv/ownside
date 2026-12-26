import type { Fields } from "@ownside/core/values";

import { createSocket } from "./socket.js";
import type { Socket } from "./socket.js";

interface Binding {
  events: readonly string[];
  session: string;
  onBound: () => void;
  onLost: () => void;
}

interface LateSteps {
  connected?: () => void;
}

/** The second connection, which carries calls and co-browsing. */
export const createStream = () => {
  let current: Binding | undefined;
  let waiting: Binding | undefined;
  const bind = (connection: Socket) => {
    if (waiting) {
      connection.emit("socket:bind", {
        context: { session_id: waiting.session },
        events: [...waiting.events],
        ray: "client",
        rooms: [],
      });
    }
  };
  const late: LateSteps = {};
  const socket = createSocket({
    onConnect: () => late.connected?.(),
    onDisconnect() {
      const lost = waiting ?? current;
      waiting = undefined;
      current = undefined;
      lost?.onLost();
    },
    reconnect: false,
    url: "wss://stream.relay.crisp.chat/",
  });
  late.connected = () => bind(socket);
  socket.on("socket:bound", () => {
    if (waiting) {
      current = waiting;
      waiting = undefined;
      current.onBound();
    }
  });
  const forget = () => {
    waiting = undefined;
    current = undefined;
  };
  return {
    bind(binding: Binding) {
      waiting = binding;
      if (socket.connected) {
        bind(socket);
      } else {
        socket.connect();
      }
    },
    dispose() {
      forget();
      socket.dispose();
    },
    emit: (name: string, data: Fields = {}) =>
      socket.emit(`client:${name}`, data),
    on: (name: string, listener: (data: Fields) => void) =>
      socket.on(`client:${name}`, listener),
    release() {
      forget();
      socket.disconnect();
    },
  };
};

export type Stream = ReturnType<typeof createStream>;
