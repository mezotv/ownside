import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

const timing = {
  delay: 1000,
  delayLimit: 30_000,
  ping: 55_000,
  pong: 10_000,
  ready: 8000,
  refused: 60_000,
  refusedLimit: 300_000,
  stable: 10_000,
};
const closes = { expired: 4001, forbidden: 4403, refused: [4008, 4029] };

export type ConnectionState = "connected" | "disconnected" | "reconnecting";

export interface SocketOptions {
  handle: string;
  onDelta: (delta: Fields) => void;
  onEvent: (event: string, data: Fields) => void;
  /** The service asks for the messages since the last one. */
  onResync: () => void;
  onState: (state: ConnectionState) => void;
  /** Renew the token. The connection opens again when that works. */
  renew: () => Promise<boolean>;
  token: () => string | undefined;
  url: string;
}

interface Act {
  open?: () => void;
}

/** The realtime connection. It reconnects by itself until it is closed. */
export const createSocket = (options: SocketOptions) => {
  let attempts = 0;
  let current: WebSocket | undefined;
  let scope = createScope();
  let wanted = false;
  let watch: (() => void) | undefined;
  let state: ConnectionState = "disconnected";
  const change = (next: ConnectionState) => {
    if (state !== next) {
      state = next;
      options.onState(next);
    }
  };
  const release = () => {
    const socket = current;
    current = undefined;
    scope.dispose();
    scope = createScope();
    socket?.close();
  };

  const act: Act = {};
  const again = (refused = false) => {
    release();
    if (!wanted) {
      return;
    }
    change("reconnecting");
    const base = refused ? timing.refused : timing.delay;
    const limit = refused ? timing.refusedLimit : timing.delayLimit;
    const delay = Math.min(base * 2 ** attempts, limit);
    attempts += 1;
    // Many visitors that lost the same server must not come back at once.
    scope.timeout(() => act.open?.(), delay * (1 + Math.random() / 2));
  };
  const reauthorize = async () => {
    release();
    if (wanted && (await options.renew())) {
      act.open?.();
    } else {
      change("disconnected");
    }
  };

  const control = new Map<string, (socket: WebSocket) => void>([
    [
      "ready",
      () => {
        watch?.();
        options.onResync();
      },
    ],
    ["reconnect", () => again()],
    ["resync", () => options.onResync()],
    ["token_expired", () => reauthorize()],
    ["token_refresh_failed", () => reauthorize()],
  ]);
  const receive = (socket: WebSocket, text: string) => {
    const message = parseFields(text);
    if (!message) {
      return;
    }
    const action = textOf(message.action);
    if (action !== undefined) {
      if (action === "pong") {
        watch?.();
      }
      control.get(action)?.(socket);
    } else if (message.kind === "delta") {
      options.onDelta(message);
    } else {
      const event = textOf(message.event);
      const data = fieldsOf(message.data);
      const cursor = textOf(message.cursor) ?? textOf(message.message_cursor);
      if (event !== undefined) {
        options.onEvent(
          event,
          cursor === undefined ? data : { ...data, cursor }
        );
      }
    }
  };

  act.open = () => {
    const token = options.token();
    release();
    if (!wanted || !token) {
      return;
    }
    change("reconnecting");
    // The page can end the chat when it hears about the change.
    if (!wanted) {
      return;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(
        `${options.url}/${options.handle}/ws?token=${encodeURIComponent(token)}`
      );
    } catch {
      again();
      return;
    }
    current = socket;
    const live = scope;
    const expect = (delay: number) => {
      watch?.();
      watch = live.timeout(() => again(), delay);
    };
    socket.addEventListener("open", () => {
      if (socket !== current) {
        return;
      }
      change("connected");
      expect(timing.ready);
      live.timeout(() => {
        attempts = 0;
      }, timing.stable);
      live.interval(() => {
        socket.send(JSON.stringify({ action: "ping" }));
        expect(timing.pong);
      }, timing.ping);
    });
    socket.addEventListener("message", ({ data }: MessageEvent<Value>) => {
      const text = textOf(data);
      if (socket === current && text !== undefined) {
        receive(socket, text);
      }
    });
    socket.addEventListener("close", ({ code }) => {
      if (socket !== current) {
        return;
      }
      if (code === closes.expired) {
        reauthorize();
      } else if (code === closes.forbidden) {
        wanted = false;
        release();
        change("disconnected");
      } else {
        again(closes.refused.includes(code));
      }
    });
  };

  return {
    /** `quiet` when the next connection follows at once. */
    close(quiet = false) {
      wanted = false;
      release();
      if (!quiet) {
        change("disconnected");
      }
    },
    connect() {
      wanted = true;
      attempts = 0;
      act.open?.();
    },
    /** Hand over a renewed token without a new connection. */
    refresh(token: string) {
      if (current?.readyState === WebSocket.OPEN) {
        current.send(JSON.stringify({ action: "token_refresh", token }));
      }
    },
    get state() {
      return state;
    },
  };
};
export type Socket = ReturnType<typeof createSocket>;
