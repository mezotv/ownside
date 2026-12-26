import { every, later } from "@ownside/core/client";
import { parseFields } from "@ownside/core/values";

const firstRetry = 3000;
const mostRetries = 5;
const pingInterval = 30_000;

export interface Envelope {
  beta: 0 | 1;
  sid: string | undefined;
  site_id: number;
  timestamp: number;
  uuid: string;
  viewportid: string;
}
export interface SocketHooks {
  onAccepted: () => void;
  onOpen: () => void;
  /** Hotjar refuses the rest of this session. */
  onRejected: () => void;
}

/**
 * Hold one connection. An unclean close leads to five attempts, each after twice
 * the wait of the one before. A clean close is final.
 */
export const createSocket = (
  signal: AbortSignal,
  url: string,
  hooks: SocketHooks
) => {
  let socket: WebSocket | undefined;
  let state: "closed" | "connecting" | "idle" | "open" = "idle";
  let prefix = "{}\n";
  let attempt = 0;
  let stopPing: (() => void) | undefined;

  const stop = () => {
    state = "closed";
    stopPing?.();
    socket?.close();
  };
  const onMessage = ({ data }: MessageEvent<string>) => {
    switch (parseFields(data)?.type) {
      case "SESSION_ACCEPTED": {
        hooks.onAccepted();
        break;
      }
      case "SESSION_RATE_LIMITED":
      case "SESSION_TOO_LARGE": {
        hooks.onRejected();
        break;
      }
      default:
    }
  };
  const connect = () => {
    let current: WebSocket;
    try {
      current = new WebSocket(url);
    } catch {
      // The page can forbid the connection.
      return;
    }
    socket = current;
    const events = { signal };
    current.addEventListener(
      "open",
      () => {
        state = "open";
        attempt = 0;
        stopPing = every(signal, pingInterval, () =>
          current.send(`${prefix}ping`)
        );
        hooks.onOpen();
      },
      events
    );
    current.addEventListener("message", onMessage, events);
    current.addEventListener(
      "close",
      ({ code, wasClean }) => {
        stopPing?.();
        if (state === "closed") {
          return;
        }
        // Code 1012 announces a restart of the server.
        if ((wasClean && code !== 1012) || attempt === mostRetries) {
          state = "closed";
          return;
        }
        state = "connecting";
        later(signal, firstRetry * 2 ** attempt, connect);
        attempt += 1;
      },
      events
    );
  };
  signal.addEventListener("abort", stop, { once: true });

  return {
    close: stop,
    /** Connect unless the socket is connected or closed for good. */
    open() {
      if (state === "idle") {
        state = "connecting";
        connect();
      }
      return state !== "closed";
    },
    get ready() {
      return state === "open";
    },
    send: (text: string) => socket?.send(`${prefix}${text}`),
    /** Every message starts with a line that names the session. */
    setPrefix(value: Envelope) {
      prefix = `${JSON.stringify(value)}\n`;
    },
  };
};
export type Socket = ReturnType<typeof createSocket>;
