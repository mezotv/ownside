import { inspect } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Hub } from "./hub.js";

/** The arguments of window.onerror. */
export interface ErrorSignal {
  column: number | undefined;
  error: Detail;
  line: number | undefined;
  msg: Detail;
  url: string | undefined;
}

export const watchErrors = (
  hub: Hub,
  handler: (signal: ErrorSignal) => void
) => {
  hub.topics.subscribe("error", handler);
  hub.topics.once("error", () => {
    const previous = globalThis.onerror;
    const replacement: OnErrorEventHandlerNonNull = (...args) => {
      const [msg, url, line, column, error] = args;
      hub.topics.publish("error", {
        column,
        error: inspect(error),
        line,
        msg: inspect(msg),
        url,
      });
      return previous ? previous.apply(globalThis, args) : false;
    };
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- only this handler gets the error of other frames and can cancel it
    globalThis.onerror = replacement;
    hub.onDispose(() => {
      if (globalThis.onerror === replacement) {
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- gives the page its own handler back
        globalThis.onerror = previous;
      }
    });
  });
};

export const watchRejections = (
  hub: Hub,
  handler: (signal: Detail) => void
) => {
  hub.topics.subscribe("unhandledrejection", handler);
  hub.topics.once("unhandledrejection", () => {
    const previous = globalThis.onunhandledrejection;
    const replacement: typeof previous = (event) => {
      hub.topics.publish("unhandledrejection", inspect(event));
      return previous ? previous.call(window, event) : true;
    };
    globalThis.onunhandledrejection = replacement;
    hub.onDispose(() => {
      if (globalThis.onunhandledrejection === replacement) {
        globalThis.onunhandledrejection = previous;
      }
    });
  });
};
