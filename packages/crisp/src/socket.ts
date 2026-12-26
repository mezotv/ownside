import {
  isFields,
  listOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

const timing = {
  attempts: 5,
  connect: 25_000,
  retry: 15_000,
  retryLimit: 60_000,
};

export interface SocketOptions {
  url: string;
  /** Used once when the first connection attempt fails. */
  rescueUrl?: string;
  reconnect: boolean;
  onConnect: (id: string) => void;
  onDisconnect?: () => void;
}
export type SocketListener = (data: Fields, raw: Value) => void;

/** Socket.IO 4 messages over one WebSocket. */
export const createSocket = (options: SocketOptions) => {
  const listeners = new Map<string, Set<SocketListener>>();
  let base = options.url;
  let attempts = 0;
  let id: string | undefined;
  let queue: string[] = [];
  let socket: WebSocket | undefined;
  let scope = createScope();
  let succeeded = false;
  let wanted = false;
  let disposed = false;

  const release = () => {
    scope.dispose();
    scope = createScope();
    socket?.close();
    socket = undefined;
    const connected = id !== undefined;
    id = undefined;
    if (connected) {
      options.onDisconnect?.();
    }
  };

  const receiveEvent = (text: string) => {
    const [name, data] = listOf(parseValue(text));
    const known = listeners.get(textOf(name) ?? "") ?? [];
    const fields = isFields(data) ? data : {};
    for (const listener of known) {
      listener(fields, data);
    }
  };

  let cancelWatch: (() => void) | undefined;
  const open = () => {
    const url = new URL(base);
    url.search = new URLSearchParams({
      EIO: "4",
      transport: "websocket",
    }).toString();
    let current: WebSocket;
    try {
      current = new WebSocket(url);
    } catch {
      return;
    }
    socket = current;

    const lost = () => {
      release();
      if (!wanted) {
        return;
      }
      if (!succeeded && options.rescueUrl && base !== options.rescueUrl) {
        base = options.rescueUrl;
        open();
        return;
      }
      if (!options.reconnect || attempts >= timing.attempts) {
        wanted = false;
        return;
      }
      const delay = Math.min(timing.retry * 2 ** attempts, timing.retryLimit);
      attempts += 1;
      // Spread reconnections of many visitors by half of the delay either way.
      scope.timeout(open, delay * (0.5 + Math.random()));
    };

    const watch = (delay: number) => {
      cancelWatch?.();
      cancelWatch = scope.timeout(lost, delay);
    };
    watch(timing.connect);

    let idle = timing.connect;
    const receive = (frame: string) => {
      if (frame.startsWith("0")) {
        const handshake = parseFields(frame.slice(1)) ?? {};
        idle =
          (numberOf(handshake.pingInterval) ?? 25_000) +
          (numberOf(handshake.pingTimeout) ?? 20_000);
        current.send("40");
      } else if (frame === "2") {
        current.send("3");
        watch(idle);
      } else if (frame.startsWith("40")) {
        id = textOf(parseFields(frame.slice(2))?.sid) ?? "";
        attempts = 0;
        succeeded = true;
        watch(idle);
        options.onConnect(id);
        const pending = queue;
        queue = [];
        for (const message of pending) {
          current.send(message);
        }
      } else if (frame.startsWith("42")) {
        receiveEvent(frame.slice(2));
      } else if (frame.startsWith("41") || frame.startsWith("44")) {
        wanted = false;
        release();
      }
    };
    current.addEventListener("message", ({ data }: MessageEvent<Value>) => {
      const frame = textOf(data);
      if (frame !== undefined && current === socket) {
        receive(frame);
      }
    });
    current.addEventListener("close", () => {
      if (current === socket) {
        lost();
      }
    });
  };

  return {
    connect() {
      if (!wanted && !disposed) {
        wanted = true;
        attempts = 0;
        open();
      }
    },
    get connected() {
      return id !== undefined;
    },
    disconnect() {
      wanted = false;
      if (id !== undefined && socket?.readyState === WebSocket.OPEN) {
        socket.send("41");
      }
      release();
    },
    /** Close for good. Work that is still waiting cannot open or send again. */
    dispose() {
      disposed = true;
      wanted = false;
      listeners.clear();
      queue = [];
      release();
      scope.dispose();
    },
    emit(name: string, data: Fields) {
      if (disposed) {
        return;
      }
      const message = `42${JSON.stringify([name, data])}`;
      if (id !== undefined && socket?.readyState === WebSocket.OPEN) {
        socket.send(message);
      } else {
        queue.push(message);
      }
    },
    get id() {
      return id ?? "";
    },
    on(name: string, listener: SocketListener) {
      const known = listeners.get(name) ?? new Set();
      known.add(listener);
      listeners.set(name, known);
      return () => {
        known.delete(listener);
      };
    },
  };
};

export type Socket = ReturnType<typeof createSocket>;
