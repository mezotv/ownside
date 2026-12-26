import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isText, parseFields } from "@ownside/core/values";

import type { Context } from "./context.js";
import { second } from "./numbers.js";
import { randomText } from "./random.js";
import { createTrustedOrigins } from "./trusted-origins.js";

export interface FrameMessage extends Fields {
  action: string;
}
/** How frames of one tab reach each other. */
export interface FrameLine {
  close: () => void;
  post: (message: FrameMessage) => void;
}
interface LineOptions {
  context: Context;
  frameId: string;
  onConnect: () => void;
  onMessage: (message: FrameMessage) => void;
  /** What this frame tells a frame that connects to it. */
  welcome: () => FrameMessage;
}
const channelName = "pendo";
const connectAction = "pendo::connect";
const connectedAction = "pendo::connectSuccess";
export const leaveAction = "frames/removeFrame";
const firstWait = 10;
const secondWait = 250;
const longestWait = 10 * second;
const attempts = 21;

const messageOf = (data: string | Fields): FrameMessage | undefined => {
  const fields = isText(data) ? parseFields(data) : fieldsOf(data);
  const action = fields?.action;
  return isText(action) ? { ...fields, action } : undefined;
};

/** Frames of one origin share a channel. Other tabs use it too, so each message names its tab. */
const openChannel = ({ context, onMessage }: LineOptions): FrameLine => {
  const { tracer } = context;
  const channel = new BroadcastChannel(channelName);
  channel.addEventListener("message", ({ data }) => {
    // SAFETY: Frames send records, and every field is checked before use.
    const message = messageOf(data as Fields);
    if (message?.tabId === tracer.tabId()) {
      onMessage(message);
    }
  });
  return {
    close: () => channel.close(),
    post: (message) =>
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A channel only reaches this origin.
      channel.postMessage({ ...message, tabId: tracer.tabId() }),
  };
};

const isInside = (frame: MessageEventSource | null, holder: Window) => {
  const waiting: Window[] = [holder];
  for (const current of waiting) {
    if (current === frame) {
      return true;
    }
    waiting.push(
      ...Array.from(
        { length: current.length },
        (_, index) => current[index]
      ).filter((child) => child !== undefined)
    );
  }
  return false;
};
/** Where the top frame is from. Firefox tells only what linked to this frame. */
const topOrigin = () => {
  const found =
    [...(location.ancestorOrigins ?? [])].at(-1) ??
    (window.parent === window.top
      ? URL.parse(document.referrer)?.origin
      : undefined) ??
    location.origin;
  return found === "null" ? undefined : found;
};
/** Frames of other origins talk through the top frame, which passes messages on. */
const openRelay = ({
  context: { config, report, signal },
  frameId,
  onConnect,
  onMessage,
  welcome,
}: LineOptions): FrameLine => {
  const ports = new Map<string, MessagePort>();
  const closed = new AbortController();
  const active = AbortSignal.any([signal, closed.signal]);
  const origins = createTrustedOrigins(config);
  /** Messages name the visitor, so only origins that the page trusts get them. */
  const isAllowed = (origin: string | undefined) =>
    origin !== "null" && origins.trusts(origin);
  /** The origin that a message to the top frame has to reach. */
  const target = () => {
    if (window.top === window) {
      return "/";
    }
    const origin = topOrigin();
    return isAllowed(origin) ? origin : undefined;
  };
  let isRefused = false;
  let port: MessagePort | undefined;
  let isConnected = false;
  const passOn = (message: FrameMessage | undefined, from?: MessagePort) => {
    if (!message || message.action.startsWith("pendo::") || active.aborted) {
      return;
    }
    if (message.action === leaveAction) {
      ports.delete(String(message.frameId));
    }
    for (const other of ports.values()) {
      if (other !== from) {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A port only reaches its other end.
        other.postMessage(message);
      }
    }
  };
  const accept = (id: string, joined: MessagePort) => {
    ports.set(id, joined);
    joined.addEventListener(
      "message",
      ({ data }) => {
        // SAFETY: Frames send records, and every field is checked before use.
        passOn(messageOf(data as Fields), joined);
      },
      { signal: active }
    );
    joined.start();
    for (const message of [{ action: connectedAction }, welcome()]) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A port only reaches its other end.
      joined.postMessage(message);
    }
  };
  /** Frames below this one ask it to pass on their messages. */
  const listen = () =>
    addEventListener(
      "message",
      ({ data, origin, ports: [joined], source }) => {
        // SAFETY: Any page can send anything here, and every field is checked before use.
        const message = messageOf(data as Fields);
        if (source !== window && !isAllowed(origin)) {
          return;
        }
        if (message?.action === leaveAction) {
          passOn(message);
        }
        if (
          message?.action === connectAction &&
          joined &&
          isInside(source, window)
        ) {
          accept(String(message.frameId), joined);
        }
      },
      { signal: active }
    );
  const connect = () => {
    const origin = target();
    if (!origin) {
      if (!isRefused) {
        isRefused = true;
        report("The origin of the top frame is not allowed");
      }
      return;
    }
    port?.close();
    const channel = new MessageChannel();
    port = channel.port1;
    port.addEventListener("message", ({ data }) => {
      // SAFETY: Frames send records, and every field is checked before use.
      const message = messageOf(data as Fields);
      if (message && isConnected) {
        onMessage(message);
      } else if (message?.action === connectedAction) {
        isConnected = true;
        onConnect();
      }
    });
    port.start();
    window.top?.postMessage({ action: connectAction, frameId }, origin, [
      channel.port2,
    ]);
  };
  const close = () => {
    closed.abort();
    for (const other of ports.values()) {
      other.close();
    }
    ports.clear();
    port?.close();
    port = undefined;
  };
  const tryAgain = (wait: number, left: number, onEnd: () => void) => {
    connect();
    later(active, wait, () => {
      if (isConnected) {
        return;
      }
      if (left > 0) {
        tryAgain(Math.min(2 * wait, longestWait), left - 1, onEnd);
      } else {
        onEnd();
      }
    });
  };
  tryAgain(firstWait, 0, () => {
    listen();
    tryAgain(secondWait, attempts, close);
  });
  return {
    close,
    post(message) {
      port?.postMessage(message);
      const origin = message.action === leaveAction ? target() : undefined;
      if (origin) {
        window.top?.postMessage(message, origin);
      }
    },
  };
};

/** Send messages to the other frames, and to this one, which treats them alike. */
export const openFrameLine = (options: LineOptions) => {
  const { context, frameId, onMessage } = options;
  const { apiKey, config, signal } = context;
  const allowsOthers = () => config.value("allowMixedApiKeyFrames") !== false;
  let isClosed = false;
  const receive = (message: FrameMessage) => {
    const isOther = message.apiKey !== apiKey;
    if (
      isClosed ||
      (isOther &&
        (message.allowMixedApiKeyFrames === false || !allowsOthers())) ||
      (message.targetFrame && message.targetFrame !== frameId) ||
      !message.action.startsWith("frames/")
    ) {
      return;
    }
    onMessage(message);
  };
  const usesChannel =
    config.flag("preferBroadcastChannel") && "BroadcastChannel" in window;
  const line = (usesChannel ? openChannel : openRelay)({
    ...options,
    onMessage: receive,
  });
  return {
    close() {
      isClosed = true;
      line.close();
    },
    post(message: FrameMessage) {
      if (isClosed) {
        return;
      }
      const whole = {
        agentInstallType: config.text("installType") ?? "native",
        allowMixedApiKeyFrames: allowsOthers(),
        apiKey,
        ...message,
      };
      line.post(whole);
      later(signal, 0, () => receive(whole));
    },
  };
};
export const requestIdFor = (frameId: string) => `${frameId}/${randomText(32)}`;
