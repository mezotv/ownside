import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const replyTimeout = 3000;
const retryDelay = 1000;
// These codes mean that one side closed the connection on purpose.
const cleanCodes = new Set([1000, 1001, 1005]);

interface Waiter {
  reject: (error: Error) => void;
  resolve: (reply: Fields) => void;
}
export interface Sent {
  /** Whether the connection that carried the message has stayed open since. */
  isDelivered: () => boolean;
}

/** The connection to the ingestion server, which answers each numbered message. */
export const createSocket = (signal: AbortSignal, url: string) => {
  const waiters = new Map<string, Waiter>();
  let socket: WebSocket | undefined;
  let opening: Promise<null> | undefined;
  let isOpen = false;
  let connection = 0;
  let count = 0;
  let stopPing: (() => void) | undefined;

  const ping = (interval: number) => {
    stopPing?.();
    stopPing = later(signal, interval, () => {
      if (isOpen) {
        socket?.send("2");
        ping(interval);
      }
    });
  };
  const reset = () => {
    stopPing?.();
    const closing = socket;
    socket = undefined;
    opening = undefined;
    isOpen = false;
    closing?.close();
    for (const waiter of waiters.values()) {
      waiter.reject(new Error("The socket closed before the reply"));
    }
  };
  const onMessage = (data: string) => {
    const packet = /^\d*/u.exec(data)?.[0] ?? "";
    const body = parseValue(data.slice(packet.length));
    if (packet === "0") {
      ping(numberOf(fieldsOf(body).pingInterval) ?? 25_000);
      return;
    }
    waiters.get(packet)?.resolve(fieldsOf(listOf(body)[0]));
  };
  const connect = () => {
    const { promise, reject, resolve } = Promise.withResolvers<null>();
    const open = () => {
      const current = new WebSocket(url);
      socket = current;
      current.addEventListener("open", () => {
        if (socket !== current) {
          return;
        }
        isOpen = true;
        connection += 1;
        count = 0;
        resolve(null);
      });
      current.addEventListener("message", ({ data }: MessageEvent<string>) =>
        onMessage(data)
      );
      current.addEventListener("error", () => {
        if (socket === current && !isOpen) {
          opening = undefined;
        }
        reject(new Error("The socket did not open"));
      });
      current.addEventListener("close", ({ code }) => {
        if (socket !== current) {
          return;
        }
        isOpen = false;
        if (!cleanCodes.has(code)) {
          later(signal, retryDelay, () => {
            if (socket === current) {
              open();
            }
          });
        }
      });
    };
    try {
      open();
    } catch {
      // The page can forbid the connection.
      reject(new Error("The socket cannot open"));
    }
    return promise;
  };
  const ready = () => {
    if (!socket || (!isOpen && !opening)) {
      opening = connect();
    }
    return opening ?? Promise.resolve(null);
  };
  const awaitReply = (packet: string) => {
    const { promise, reject, resolve } = Promise.withResolvers<Fields>();
    const cancel = later(signal, replyTimeout, () => {
      waiters.delete(packet);
      reject(new Error("The server did not reply in time"));
      reset();
    });
    const settle = () => {
      cancel();
      waiters.delete(packet);
    };
    waiters.set(packet, {
      reject(error) {
        settle();
        reject(error);
      },
      resolve(reply) {
        settle();
        resolve(reply);
      },
    });
    return promise;
  };
  signal.addEventListener("abort", reset, { once: true });

  return {
    /** Connect early, so that the first message does not wait. */
    async open() {
      try {
        await ready();
      } catch {
        // Sending falls back to another service.
      }
    },
    async send(name: string, body: Fields, onSent?: (sent: Sent) => void) {
      if (!isOpen) {
        await ready();
        signal.throwIfAborted();
      }
      count += 1;
      socket?.send(`42${count}${JSON.stringify([name, body])}`);
      if (isOpen) {
        const used = connection;
        onSent?.({ isDelivered: () => isOpen && connection === used });
      }
      const reply = await awaitReply(`43${count}`);
      return isFields(reply) ? reply : {};
    },
  };
};
export type Socket = ReturnType<typeof createSocket>;
