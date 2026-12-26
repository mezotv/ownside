import { every, later } from "@ownside/core/client";

const keepAlive = 60;
const longestDelay = 128;
const mostWaiting = 5000;
const kinds = {
  acknowledged: 4,
  connect: 1,
  connected: 2,
  disconnect: 14,
  ping: 12,
  publish: 3,
  subscribe: 8,
  unsubscribe: 10,
} as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const word = (value: number) => [Math.floor(value / 256), value % 256];
const text = (value: string) => {
  const bytes = encoder.encode(value);
  return [...word(bytes.length), ...bytes];
};

/** Build one control packet of MQTT 3.1.1. */
export const packet = (
  kind: number,
  flags: number,
  body: readonly number[]
) => {
  const size: number[] = [];
  let rest = body.length;
  do {
    const digit = rest % 128;
    rest = Math.floor(rest / 128);
    size.push(rest > 0 ? digit + 128 : digit);
  } while (rest > 0);
  return Uint8Array.from([kind * 16 + flags, ...size, ...body]);
};

export interface Packet {
  body: Uint8Array;
  flags: number;
  kind: number;
}
/** Split received bytes into packets. The rest belongs to the next message. */
export const readPackets = (bytes: Uint8Array) => {
  const packets: Packet[] = [];
  let start = 0;
  while (start < bytes.length) {
    let position = start + 1;
    let size = 0;
    let scale = 1;
    let digit = 128;
    while (digit >= 128 && position < bytes.length) {
      digit = bytes[position] ?? 0;
      size += (digit % 128) * scale;
      scale *= 128;
      position += 1;
    }
    if (digit >= 128 || position + size > bytes.length) {
      break;
    }
    const first = bytes[start] ?? 0;
    packets.push({
      body: bytes.subarray(position, position + size),
      flags: first % 16,
      kind: Math.floor(first / 16),
    });
    start = position + size;
  }
  return { packets, rest: bytes.slice(start) };
};

export interface BrokerMessage {
  retained: boolean;
  text: string;
  topic: string;
}
export interface BrokerOptions {
  clientId: string;
  onConnect: (isAgain: boolean) => void;
  onLost: () => void;
  onMessage: (message: BrokerMessage) => void;
  /** The server gives every visitor the same secret. */
  secret: string;
  signal: AbortSignal;
  url: string;
  userName: string;
  /** The server empties this topic when the visitor disappears. */
  willTopic: string;
}

/** A small MQTT client. Messages are delivered at least once. */
export const createBroker = ({
  clientId,
  onConnect,
  onLost,
  onMessage,
  secret,
  signal,
  url,
  userName,
  willTopic,
}: BrokerOptions) => {
  const life = new AbortController();
  const active = AbortSignal.any([life.signal, signal]);
  let socket: WebSocket | undefined;
  let isConnected = false;
  let wasConnected = false;
  let isAnswered = true;
  let number = 0;
  let delay = 1;
  let received: Uint8Array = new Uint8Array();
  let waiting: Uint8Array<ArrayBuffer>[] = [];
  let stopPing: (() => void) | undefined;

  const nextNumber = () => {
    number = (number % 65_535) + 1;
    return word(number);
  };
  const send = (bytes: Uint8Array<ArrayBuffer>) => {
    if (isConnected) {
      socket?.send(bytes);
    } else if (waiting.length < mostWaiting) {
      waiting.push(bytes);
    }
  };
  const greet = () => {
    // Clean session, a retained will, a user name and a secret.
    const flags = 2 + 4 + 32 + 64 + 128;
    socket?.send(
      packet(kinds.connect, 0, [
        ...text("MQTT"),
        4,
        flags,
        ...word(keepAlive),
        ...text(clientId),
        ...text(willTopic),
        ...text(""),
        ...text(userName),
        ...text(secret),
      ])
    );
  };
  const onConnected = () => {
    isConnected = true;
    isAnswered = true;
    delay = 1;
    stopPing = every(active, keepAlive * 1000, () => {
      if (isAnswered) {
        isAnswered = false;
        socket?.send(packet(kinds.ping, 0, []));
      } else {
        socket?.close();
      }
    });
    const isAgain = wasConnected;
    wasConnected = true;
    onConnect(isAgain);
    const items = waiting;
    waiting = [];
    for (const item of items) {
      socket?.send(item);
    }
  };
  const onPublish = ({ body, flags }: Packet) => {
    const size = (body[0] ?? 0) * 256 + (body[1] ?? 0);
    const topic = decoder.decode(body.subarray(2, 2 + size));
    let start = 2 + size;
    if (Math.floor(flags / 2) % 4 > 0) {
      send(packet(kinds.acknowledged, 0, [...body.subarray(start, start + 2)]));
      start += 2;
    }
    onMessage({
      retained: flags % 2 === 1,
      text: decoder.decode(body.subarray(start)),
      topic,
    });
  };
  const onPacket = (item: Packet) => {
    if (item.kind === kinds.connected) {
      if (item.body[1] === 0) {
        onConnected();
      } else {
        // The server does not accept this visitor. Another attempt cannot help.
        life.abort();
      }
    } else if (item.kind === kinds.publish) {
      onPublish(item);
    } else {
      isAnswered = true;
    }
  };
  const open = () => {
    const current = new WebSocket(url, ["mqtt"]);
    current.binaryType = "arraybuffer";
    socket = current;
    received = new Uint8Array();
    current.addEventListener("open", greet);
    current.addEventListener(
      "message",
      ({ data }: MessageEvent<ArrayBuffer>) => {
        const bytes = new Uint8Array(data);
        const all = new Uint8Array(received.length + bytes.length);
        all.set(received);
        all.set(bytes, received.length);
        const { packets, rest } = readPackets(all);
        received = rest;
        for (const next of packets) {
          onPacket(next);
        }
      }
    );
    current.addEventListener("close", () => {
      if (socket !== current) {
        return;
      }
      socket = undefined;
      stopPing?.();
      if (isConnected) {
        isConnected = false;
        onLost();
      }
      later(active, delay * 1000, open);
      delay = Math.min(delay * 2, longestDelay);
    });
  };
  const close = () => {
    const closing = socket;
    socket = undefined;
    stopPing?.();
    waiting = [];
    if (isConnected) {
      isConnected = false;
      // After a refusal nothing is sent. The server then uses the will of the visitor.
      if (!signal.aborted) {
        closing?.send(packet(kinds.disconnect, 0, []));
      }
      onLost();
    }
    closing?.close();
  };
  active.addEventListener("abort", close, { once: true });
  if (!active.aborted) {
    open();
  }

  return {
    disconnect: () => life.abort(),
    get isConnected() {
      return isConnected;
    },
    publish(topic: string, message: string, retained = false) {
      send(
        packet(kinds.publish, 2 + (retained ? 1 : 0), [
          ...text(topic),
          ...nextNumber(),
          ...encoder.encode(message),
        ])
      );
    },
    subscribe(topics: readonly string[]) {
      if (topics.length > 0) {
        send(
          packet(kinds.subscribe, 2, [
            ...nextNumber(),
            ...topics.flatMap((topic) => [...text(topic), 1]),
          ])
        );
      }
    },
    unsubscribe(topic: string) {
      send(packet(kinds.unsubscribe, 2, [...nextNumber(), ...text(topic)]));
    },
  };
};
export type Broker = ReturnType<typeof createBroker>;
