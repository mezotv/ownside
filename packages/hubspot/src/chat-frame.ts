import { textOf, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export type SendToChat = (type: string, data?: Fields | string) => void;
export type HearChat = (
  type: string,
  data: Value,
  source: MessageEvent["source"]
) => void;

interface Line {
  hear: HearChat;
  origin: string;
  signal: AbortSignal;
  uuid: string;
}

/** Speak with the pages of the chat: the frame, and a window that it may open. */
export const chatLine = ({ hear, origin, signal, uuid }: Line) => {
  const waiting: string[] = [];
  let frame: HTMLIFrameElement | undefined;
  let detached: Window | undefined;

  window.addEventListener(
    "message",
    (event: MessageEvent<Value>) => {
      if (event.origin === origin) {
        const message = parseFields(textOf(event.data));
        const type = textOf(message?.type);
        if (type && message?.uuid === uuid) {
          hear(type, message.data, event.source);
        }
      }
    },
    { signal }
  );
  const isReady = () =>
    frame?.isConnected && frame.contentDocument?.URL !== "about:blank";
  const send: SendToChat = (type, data = {}) => {
    const text = JSON.stringify({ data, type });
    if (isReady()) {
      frame?.contentWindow?.postMessage(text, origin);
      // HubSpot sends the messages that waited in this order, the latest first.
      for (const entry of waiting.splice(0)) {
        frame?.contentWindow?.postMessage(entry, origin);
      }
    } else {
      waiting.unshift(text);
    }
    if (detached?.closed) {
      detached = undefined;
    }
    detached?.postMessage(text, origin);
  };
  return {
    /** Answer the page that asked. */
    answer(source: MessageEvent["source"], type: string, data: Fields) {
      source?.postMessage(JSON.stringify({ data, type }), {
        targetOrigin: origin,
      });
    },
    /** The visitor moved the chat to a window of its own. */
    detach(source: MessageEvent["source"]) {
      if (source && source !== frame?.contentWindow) {
        // SAFETY: Pages of the chat post from windows, never from workers or ports.
        detached = source as Window;
      }
    },
    send,
    setFrame(next: HTMLIFrameElement | undefined) {
      frame = next;
    },
  };
};
