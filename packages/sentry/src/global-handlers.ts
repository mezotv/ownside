import type { Client } from "./client.js";
import { objectOf, inspect, isError, isPrimitive, member } from "./detail.js";
import type { Detail } from "./detail.js";
import type { SentryEvent } from "./events.js";
import { eventFromThrown } from "./exceptions.js";
import { watchErrors, watchRejections } from "./instrument-errors.js";
import type { ErrorSignal } from "./instrument-errors.js";
import type { Integration } from "./options.js";
import { shortenDataUrl } from "./urls.js";

const kind = "auto.browser.global_handlers";

/** An error without a stack still says where it happened. */
const locate = (event: SentryEvent, signal: ErrorSignal) => {
  const [first = {}] = event.exception?.values ?? [];
  if (first.stacktrace?.frames?.length) {
    return;
  }
  const { column, line, url } = signal;
  const file = url?.startsWith("data:")
    ? `<${shortenDataUrl(url, false)}>`
    : url;
  first.stacktrace = {
    frames: [
      {
        colno: column,
        filename: file || location.href,
        function: "?",
        in_app: true,
        lineno: line,
      },
    ],
  };
  event.exception = {
    ...event.exception,
    values: [first, ...(event.exception?.values?.slice(1) ?? [])],
  };
};

const reasonOf = (event: Detail) => {
  if (isPrimitive(event)) {
    return event;
  }
  if ("reason" in event) {
    return member(event, "reason");
  }
  // Some promise libraries put the rejection in the detail of a custom event.
  const detail = member(event, "detail");
  return !isPrimitive(detail) && "reason" in detail
    ? member(detail, "reason")
    : event;
};

const onError = (client: Client, signal: ErrorSignal) => {
  const { error, msg } = signal;
  const event = eventFromThrown(client.getOptions(), error || msg);
  locate(event, signal);
  event.level = "error";
  client.hub.scope.captureEvent(event, {
    mechanism: { handled: false, type: `${kind}.onerror` },
    originalException: error,
  });
};
const onRejection = (client: Client, signal: Detail) => {
  const reason = reasonOf(signal);
  const event: SentryEvent =
    isPrimitive(reason) && !isError(reason)
      ? {
          exception: {
            values: [
              {
                type: "UnhandledRejection",
                value: `Non-Error promise rejection captured with value: ${String(reason)}`,
              },
            ],
          },
        }
      : eventFromThrown(client.getOptions(), reason, undefined, true);
  event.level = "error";
  client.hub.scope.captureEvent(event, {
    mechanism: { handled: false, type: `${kind}.onunhandledrejection` },
    originalException: inspect(reason),
  });
};

/** Report errors and rejections that no page code handled. */
export const globalHandlersIntegration = (
  options: { onerror?: boolean; onunhandledrejection?: boolean } = {}
): Integration => ({
  name: "GlobalHandlers",
  setup(client) {
    const { hub } = client;
    hub.topics.once("stack-trace-limit", () => {
      const host: { stackTraceLimit?: number } = objectOf(Error);
      const previous = host.stackTraceLimit;
      host.stackTraceLimit = 50;
      hub.onDispose(() => {
        if (previous !== undefined && host.stackTraceLimit === 50) {
          host.stackTraceLimit = previous;
        }
      });
    });
    const active = () => hub.client === client && hub.ignoreErrors === 0;
    if (options.onerror ?? true) {
      watchErrors(hub, (signal) => active() && onError(client, signal));
    }
    if (options.onunhandledrejection ?? true) {
      watchRejections(hub, (signal) => active() && onRejection(client, signal));
    }
  },
});
