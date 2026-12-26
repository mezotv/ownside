import { later } from "@ownside/core/client";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Connection, ConnectionOptions } from "./connection.js";
import { openPolling } from "./polling.js";
import { openSocket } from "./socket.js";

// Ably realtime protocol 1.1, which carries chat updates.
const action = {
  ack: 1,
  attach: 10,
  attached: 11,
  auth: 17,
  connected: 4,
  detached: 13,
  disconnected: 6,
  error: 9,
  message: 15,
  presence: 14,
} as const;
const enter = 2;
const fallbackHosts = [
  "a.ably-realtime.com",
  "b.ably-realtime.com",
  "c.ably-realtime.com",
  "d.ably-realtime.com",
  "e.ably-realtime.com",
];
const socketHosts = ["realtime.ably.io", ...fallbackHosts];
const httpHosts = ["rest.ably.io", ...fallbackHosts];
const timing = {
  connect: 10_000,
  connectSocket: 6000,
  idleGrace: 10_000,
  retry: 15_000,
  retryFirst: 500,
  retryLater: 30_000,
  suspendAfter: 120_000,
};

export type Listener = (data: Fields) => void;
interface Options {
  onConnected: () => void;
  refreshToken: () => Promise<string>;
  signal: AbortSignal;
  token: string;
}
interface Channel {
  attached: boolean;
  listeners: Map<string, Listener>;
  present: boolean;
}
interface Pending {
  frame: Fields;
  serial?: number;
}

const readData = ({ data, encoding }: Fields) =>
  fieldsOf(encoding === "json" ? parseValue(textOf(data)) : data);

const hasSockets = () => "WebSocket" in globalThis;

/** Keep one connection open, and restore its channels after every interruption. */
export class Realtime {
  readonly #channels = new Map<string, Channel>();
  readonly #options: Options;
  #attempts = 0;
  #cancelTimer: (() => void) | undefined;
  #connected = false;
  #connection = "";
  /** Whether the service answered on the current connection. */
  #heard = false;
  #idle = 15_000;
  #lastSerial = -1;
  #link: Connection | undefined;
  #outbox: Pending[] = [];
  #serial = 0;
  #since = Date.now();
  #token: string;
  #usesHttp = !hasSockets();

  constructor(options: Options) {
    this.#options = options;
    this.#token = options.token;
    const { signal } = options;
    signal.addEventListener("abort", () => this.#stop(), { once: true });
    window.addEventListener("pagehide", () => this.#stop(), { signal });
    window.addEventListener(
      "pageshow",
      ({ persisted }) => persisted && this.#open(),
      { signal }
    );
    this.#open();
  }

  #stop() {
    this.#cancelTimer?.();
    if (this.#connected) {
      this.#link?.leave();
    }
    this.#drop();
  }

  #drop() {
    const link = this.#link;
    this.#link = undefined;
    this.#connected = false;
    for (const channel of this.#channels.values()) {
      channel.attached = false;
    }
    link?.close();
  }

  #watch(delay: number) {
    this.#cancelTimer?.();
    this.#cancelTimer = later(this.#options.signal, delay, () =>
      this.#interrupted()
    );
  }

  #open() {
    const { signal } = this.#options;
    if (this.#link || signal.aborted) {
      return;
    }
    this.#heard = false;
    const hosts = this.#usesHttp ? httpHosts : socketHosts;
    const options: ConnectionOptions = {
      host: hosts[this.#attempts % hosts.length] ?? "",
      onFrame: (frame) => this.#receive(frame),
      onLost: () => this.#interrupted(),
      signal,
      token: () => this.#token,
    };
    this.#link = this.#usesHttp ? openPolling(options) : openSocket(options);
    this.#watch(this.#usesHttp ? timing.connect : timing.connectSocket);
  }

  /** Choose HTTP for a host whose WebSocket does not answer, and then another host. */
  #chooseNext() {
    if (!this.#heard && !this.#usesHttp) {
      this.#usesHttp = true;
      return;
    }
    this.#attempts += 1;
    if (!this.#heard) {
      this.#usesHttp = !hasSockets();
    }
  }

  #interrupted() {
    const { signal } = this.#options;
    const first = this.#connected;
    if (first) {
      this.#since = Date.now();
    }
    this.#drop();
    this.#chooseNext();
    // Go straight to another host while some are untried, then slow down.
    let delay = timing.retry;
    if (first || this.#attempts < socketHosts.length) {
      delay = timing.retryFirst;
    } else if (Date.now() - this.#since > timing.suspendAfter) {
      delay = timing.retryLater;
    }
    this.#cancelTimer?.();
    this.#cancelTimer = later(signal, delay, () => this.#open());
  }

  async #renewToken() {
    try {
      this.#token = await this.#options.refreshToken();
      return true;
    } catch {
      return false;
    }
  }

  #write(frame: Fields) {
    this.#link?.send(frame);
  }

  #connectedTo(frame: Fields) {
    const id = textOf(frame.connectionId) ?? "";
    if (id !== this.#connection) {
      this.#connection = id;
      this.#serial = 0;
      this.#lastSerial = -1;
      for (const pending of this.#outbox) {
        delete pending.serial;
      }
    }
    this.#attempts = 0;
    this.#connected = true;
    for (const name of this.#channels.keys()) {
      this.#write({ action: action.attach, channel: name });
    }
    this.#options.onConnected();
    this.#sendPending();
  }

  #sendPending() {
    if (!this.#connected) {
      return;
    }
    for (const pending of this.#outbox) {
      if (pending.serial === undefined) {
        pending.serial = this.#serial;
        this.#serial += 1;
        this.#write({ ...pending.frame, msgSerial: pending.serial });
      }
    }
  }

  #deliver(frame: Fields) {
    const serial = numberOf(frame.connectionSerial);
    if (serial !== undefined) {
      // A restored connection can repeat messages.
      if (serial <= this.#lastSerial) {
        return;
      }
      this.#lastSerial = serial;
    }
    const channel = this.#channels.get(textOf(frame.channel) ?? "");
    for (const message of listOf(frame.messages).map(fieldsOf)) {
      channel?.listeners.get(textOf(message.name) ?? "")?.(readData(message));
    }
  }

  #attached(name: string) {
    const channel = this.#channels.get(name);
    if (channel && !channel.attached) {
      channel.attached = true;
      if (channel.present) {
        this.#announce(name);
      }
    }
  }

  #announce(name: string) {
    this.#outbox.push({
      frame: {
        action: action.presence,
        channel: name,
        presence: [{ action: enter }],
      },
    });
    this.#sendPending();
  }

  async #receive(frame: Fields) {
    this.#heard = true;
    const details = fieldsOf(frame.connectionDetails);
    this.#idle = numberOf(details.maxIdleInterval) || this.#idle;
    this.#watch(this.#idle + timing.idleGrace);
    switch (frame.action) {
      case action.connected: {
        return this.#connectedTo(frame);
      }
      case action.ack: {
        const from = numberOf(frame.msgSerial) ?? 0;
        const until = from + (numberOf(frame.count) ?? 1);
        this.#outbox = this.#outbox.filter(
          ({ serial }) => serial === undefined || serial >= until
        );
        return;
      }
      case action.attached: {
        return this.#attached(textOf(frame.channel) ?? "");
      }
      case action.detached: {
        const name = textOf(frame.channel) ?? "";
        const channel = this.#channels.get(name);
        if (channel) {
          channel.attached = false;
          this.#write({ action: action.attach, channel: name });
        }
        return;
      }
      case action.message: {
        return this.#deliver(frame);
      }
      case action.auth: {
        if (await this.#renewToken()) {
          this.#write({
            action: action.auth,
            auth: { accessToken: this.#token },
          });
        }
        return;
      }
      case action.disconnected:
      case action.error: {
        if (textOf(frame.channel)) {
          return;
        }
        const code = numberOf(fieldsOf(frame.error).code) ?? 0;
        // These codes report an expired or invalid token.
        if (code >= 40_140 && code < 40_150) {
          await this.#renewToken();
        }
        this.#interrupted();
        break;
      }
      default:
    }
  }

  #channel(name: string) {
    const existing = this.#channels.get(name);
    if (existing) {
      return existing;
    }
    const channel: Channel = {
      attached: false,
      listeners: new Map(),
      present: false,
    };
    this.#channels.set(name, channel);
    if (this.#connected) {
      this.#write({ action: action.attach, channel: name });
    }
    return channel;
  }

  subscribe(name: string, event: string, listener: Listener) {
    this.#channel(name).listeners.set(event, listener);
  }

  /** Show the visitor as present. */
  enter(name: string) {
    const channel = this.#channel(name);
    channel.present = true;
    if (channel.attached) {
      this.#announce(name);
    }
  }

  publish(name: string, event: string, data: Fields) {
    this.#outbox.push({
      frame: {
        action: action.message,
        channel: name,
        messages: [
          { data: JSON.stringify(data), encoding: "json", name: event },
        ],
      },
    });
    this.#sendPending();
  }
}
