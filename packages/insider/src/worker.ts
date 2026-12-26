import { isFields, isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

interface Message {
  body?: Fields;
  reply?: ((data: Value) => void) | undefined;
  type: string;
}

const frameId = "insider-worker";
/**
 * Insider can keep its data on its own domain, in a hidden page. Without that page,
 * every question gets an empty answer at once.
 */
export const createWorker = (
  signal: AbortSignal,
  options: { enabled: boolean; parent: string; url: string }
) => {
  const waiting: Message[] = [];
  const hooks: (() => void)[] = [];
  let frame: HTMLIFrameElement | undefined;
  let ready = !options.enabled;

  const post = (message: Message) => {
    const channel = new MessageChannel();
    channel.port1.addEventListener("message", (event) => {
      if (!signal.aborted) {
        message.reply?.(event.data);
      }
    });
    channel.port1.start();
    frame?.contentWindow?.postMessage(
      { channel: true, message: message.body, type: message.type },
      new URL(options.url).origin,
      [channel.port2]
    );
  };
  if (options.enabled) {
    frame = document.createElement("iframe");
    frame.style.display = "none";
    frame.id = frameId;
    frame.src = options.url;
    frame.addEventListener(
      "load",
      () => {
        for (const message of waiting.splice(0)) {
          post(message);
        }
        ready = true;
        for (const hook of hooks.splice(0)) {
          hook();
        }
      },
      { signal }
    );
    signal.addEventListener("abort", () => frame?.remove(), { once: true });
    (document.querySelector(options.parent) ?? document.body).append(frame);
  }

  const send = (message: Message) => {
    if (!options.enabled) {
      return;
    }
    if (ready) {
      post(message);
    } else {
      waiting.push(message);
    }
  };
  return {
    /** Ask the page for a record. A page that does not answer never calls back. */
    ask(name: string, reply: (data: Fields) => void) {
      const receive = (data: Value) => reply(isFields(data) ? data : {});
      if (options.enabled) {
        send({ reply: receive, type: name });
      } else {
        receive({});
      }
    },
    /** Ask the page for a text. Without the page, the text is empty. */
    askText(name: string, reply: (text: string) => void) {
      const receive = (data: Value) => reply(isText(data) ? data : "");
      if (options.enabled) {
        send({ reply: receive, type: name });
      } else {
        receive("");
      }
    },
    mirror(
      body: { content?: string; name: string },
      action: "delete" | "write"
    ) {
      send({ body: { action, ...body }, type: "storageData" });
    },
    /** Get everything that other sites of the same company stored. */
    read(reply: (entries: Fields[]) => void) {
      if (!options.enabled) {
        reply([]);
        return;
      }
      send({
        body: { action: "read" },
        reply: (data) =>
          reply(
            (Array.isArray(data) ? data : []).flatMap((entry) =>
              isFields(entry) && isPresent(entry.key) ? [entry] : []
            )
          ),
        type: "storageData",
      });
    },
    tell: (name: string) => send({ type: name }),
    whenReady(hook: () => void) {
      if (ready) {
        hook();
      } else {
        hooks.push(hook);
      }
    },
  };
};
export type Worker = ReturnType<typeof createWorker>;
