import type { Fields } from "@ownside/core/values";

export interface ConnectionOptions {
  host: string;
  onFrame: (frame: Fields) => void;
  /** The connection ended without a call of `close`. */
  onLost: () => void;
  /** Aborts when the visitor withdraws or the chat goes away. */
  signal: AbortSignal;
  /** Read the current token, because the service can ask for a new one. */
  token: () => string;
}

/** One connection to the service, over a WebSocket or over HTTP. */
export interface Connection {
  close: () => void;
  /** Tell the service that the visitor leaves. */
  leave: () => void;
  send: (frame: Fields) => void;
}

export const protocol = {
  heartbeats: "true",
  lib: "js-web-1.1.24",
  v: "1.1",
} as const;
