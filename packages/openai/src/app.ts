import { isFields, isPresent, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The Android app adds an object that replies with message events. */
interface AndroidBridge {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<Value>) => void
  ) => void;
  postMessage: (message: string) => void;
  removeEventListener: AndroidBridge["addEventListener"];
}
/** The iOS app adds a handler that replies with a promise. */
interface AppleBridge {
  postMessage: (message: string) => Promise<Value>;
}
type BridgeName = "openaiAdClickContextV1" | "openaiConversionEvent";
interface AppWindow
  extends Window, Partial<Record<BridgeName, Partial<AndroidBridge>>> {
  webkit?: {
    messageHandlers?: Partial<Record<BridgeName, Partial<AppleBridge>>>;
  };
}

const isApple = (
  bridge: Partial<AppleBridge> | undefined
): bridge is AppleBridge => bridge?.postMessage !== undefined;
const isAndroid = (
  bridge: Partial<AndroidBridge> | undefined
): bridge is AndroidBridge =>
  [
    bridge?.addEventListener,
    bridge?.postMessage,
    bridge?.removeEventListener,
  ].every(isPresent);

const longestReply = 4096;
/** Ask the ChatGPT app. Gives undefined outside the app, and no reply after the timeout. */
const ask = (name: BridgeName, timeout: number, message?: Fields) => {
  const host: AppWindow = window;
  const apple = host.webkit?.messageHandlers?.[name];
  const android = host[name];
  if (!isApple(apple) && !isAndroid(android)) {
    return;
  }
  // oxlint-disable-next-line promise/avoid-new -- The Android app replies with events.
  return new Promise<Value>((resolve) => {
    let stop: (() => void) | undefined;
    const finish = (reply?: Value) => {
      stop?.();
      resolve(reply);
    };
    const timer = window.setTimeout(finish, timeout);
    stop = () => window.clearTimeout(timer);
    const start = async () => {
      try {
        if (isApple(apple)) {
          const text = message ? JSON.stringify(message) : "get";
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The app bridge is not a window.
          finish(await apple.postMessage(text));
        } else if (isAndroid(android)) {
          const requestId = crypto.randomUUID();
          const read = ({ data }: MessageEvent<Value>) => {
            const text = textOf(data);
            const reply =
              text && text.length <= longestReply
                ? parseFields(text)
                : undefined;
            if (reply?.requestId === requestId) {
              finish(reply);
            }
          };
          stop = () => {
            window.clearTimeout(timer);
            android.removeEventListener("message", read);
          };
          android.addEventListener("message", read);
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The app bridge is not a window.
          android.postMessage(JSON.stringify({ ...message, requestId }));
        }
      } catch {
        finish();
      }
    };
    start();
  });
};

/**
 * Ask the app which ad opened this page. Calls back once, with the click ID if
 * the app has one. `finish` ends the wait early.
 */
export const requestClick = (settle: (click?: string) => void) => {
  const reply = ask("openaiAdClickContextV1", 250);
  if (!reply) {
    return;
  }
  let waiting = true;
  const finish = (click?: string) => {
    if (waiting) {
      waiting = false;
      settle(click);
    }
  };
  const read = async () => {
    const context = await reply;
    const click = isFields(context) ? textOf(context.oppref) : undefined;
    finish(click?.trim() && click.isWellFormed() ? click : undefined);
  };
  return { finish: () => finish(), settled: read() };
};

const mostOffers = 4;
let offers = 0;
/** Offer a batch to the app. Gives false when the app does not take every event. */
export const offerBatch = async (
  batch: { body: string; pixelId: string; sdkVersion: string },
  count: number
) => {
  if (offers >= mostOffers) {
    return false;
  }
  offers += 1;
  try {
    const reply = await ask("openaiConversionEvent", 2000, {
      ...batch,
      version: 1,
    });
    return (
      isFields(reply) && reply.version === 1 && reply.accepted_events === count
    );
  } finally {
    offers -= 1;
  }
};
