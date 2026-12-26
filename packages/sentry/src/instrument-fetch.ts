import { seconds } from "./clock.js";
import {
  objectOf,
  hide,
  inspect,
  isError,
  isPrimitive,
  isString,
  member,
} from "./detail.js";
import type { Detail } from "./detail.js";
import type { Hub } from "./hub.js";
import { patch } from "./patch.js";

export type FetchArgs = Parameters<typeof fetch>;
export interface FetchData {
  method: string;
  url: string;
  /** The id of the span that covers this request. */
  __span?: string;
  request_body_size?: number;
  response_body_size?: number;
}
export interface FetchSignal {
  /** The arguments themselves. A handler may add headers before the call. */
  args: FetchArgs;
  fetchData: FetchData;
  startTimestamp: number;
  endTimestamp?: number;
  response?: Response;
  error?: Detail;
  virtualError: Error;
}
export interface FetchEndSignal {
  endTimestamp: number;
  response: Response;
}

const milliseconds = () => seconds() * 1000;
const urlOf = (input: Detail) => {
  if (isString(input)) {
    return input;
  }
  const url = member(input, "url");
  return isString(url) ? url : String(input ?? "");
};
export const readFetchArgs = ([input, init]: Partial<FetchArgs>): FetchData => {
  const method = init?.method ?? member(inspect(input), "method");
  return {
    method: method ? String(method).toUpperCase() : "GET",
    url: urlOf(inspect(input)),
  };
};

const isNative = (candidate: typeof fetch) =>
  /^function\s+\w+\(\)\s+\{\s+\[native code\]\s+\}$/u.test(
    Function.prototype.toString.call(candidate)
  );
/** A fetch polyfill sends with XMLHttpRequest, which is already watched. */
const hasNativeFetch = () => {
  if (!("fetch" in globalThis)) {
    return false;
  }
  if (isNative(fetch)) {
    return true;
  }
  const frame = document.createElement("iframe");
  frame.hidden = true;
  document.head.append(frame);
  const inner: typeof globalThis | null = objectOf(frame.contentWindow);
  const native = Boolean(inner?.fetch && isNative(inner.fetch));
  frame.remove();
  return native;
};

const networkErrors = new Set([
  "Failed to fetch",
  "Load failed",
  "NetworkError when attempting to fetch resource.",
]);
/** Browsers do not say which host failed. Add it so that errors can be told apart. */
const nameHost = (hub: Hub, error: Error, url: string) => {
  const mode = hub.client?.getOptions().enhanceFetchErrorMessages ?? "always";
  const host = URL.parse(url)?.host;
  if (
    mode === false ||
    host === undefined ||
    error.name !== "TypeError" ||
    !networkErrors.has(error.message)
  ) {
    return;
  }
  if (mode === "always") {
    error.message = `${error.message} (${host})`;
  } else {
    hide(error, "__sentry_fetch_url_host__", host);
  }
};

const install = (
  hub: Hub,
  name: string,
  wrap: (args: FetchArgs) => {
    resolved: (response: Response) => void;
    rejected: (error: Detail) => void;
  }
) => {
  hub.topics.once(name, () => {
    if (hasNativeFetch()) {
      patch(
        hub,
        globalThis,
        "fetch",
        (original) =>
          new Proxy(original, {
            async apply(target, _receiver, args: FetchArgs) {
              if (hub.signal.aborted) {
                return target.apply(globalThis, args);
              }
              const { rejected, resolved } = wrap(args);
              let response: Response;
              try {
                response = await target.apply(globalThis, args);
              } catch (error) {
                rejected(inspect(error));
                throw error;
              }
              resolved(response);
              return response;
            },
          })
      );
    }
  });
};

export const watchFetch = (
  hub: Hub,
  handler: (signal: FetchSignal) => void
) => {
  install(hub, "fetch", (args) => {
    // A failed fetch has no useful stack, so keep the one of the call.
    const virtualError = new Error("fetch");
    const start: FetchSignal = {
      args,
      fetchData: readFetchArgs(args),
      startTimestamp: milliseconds(),
      virtualError,
    };
    hub.topics.publish("fetch", { ...start });
    return {
      rejected(error) {
        const endTimestamp = milliseconds();
        hub.topics.publish("fetch", { ...start, endTimestamp, error });
        if (isError(error)) {
          if (error.stack === undefined && virtualError.stack) {
            error.stack = virtualError.stack;
            hide(error, "framesToPop", 1);
          }
          nameHost(hub, error, start.fetchData.url);
        }
      },
      resolved(response) {
        const endTimestamp = milliseconds();
        hub.topics.publish("fetch", { ...start, endTimestamp, response });
      },
    };
  });
  return hub.topics.subscribe("fetch", handler);
};

const longestRead = 90_000;
const longestChunk = 5000;
/** Read a copy of the body to learn when the server finished sending it. */
const readToEnd = async (copy: Response, signal: AbortSignal) => {
  const reader = copy.body?.getReader();
  if (!reader) {
    return false;
  }
  const stop = async () => {
    try {
      await reader.cancel();
    } catch {
      // The page may have cancelled the stream first.
    }
  };
  const longest = setTimeout(stop, longestRead);
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const expire = () => {
    timedOut = true;
    void stop();
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      quiet = setTimeout(expire, longestChunk);
      // oxlint-disable-next-line no-await-in-loop -- chunks arrive one after another
      const { done } = await reader.read();
      clearTimeout(quiet);
      if (done) {
        return !timedOut && !signal.aborted;
      }
    }
  } catch {
    return false;
  } finally {
    clearTimeout(quiet);
    clearTimeout(longest);
    signal.removeEventListener("abort", stop);
  }
};
const streamingTypes = [
  "text/event-stream",
  "application/x-ndjson",
  "application/stream+json",
];
export const isStream = ({ headers }: Response) => {
  const type = headers.get("content-type") ?? "";
  return (
    !headers.get("content-length") &&
    streamingTypes.some((prefix) => type.startsWith(prefix))
  );
};
/** Report when the body of a streamed response has arrived completely. */
export const watchFetchEnd = (
  hub: Hub,
  handler: (signal: FetchEndSignal) => void
) => {
  install(hub, "fetch-body-resolved", () => ({
    rejected() {
      // The other wrapper reports failures.
    },
    async resolved(response) {
      if (!hub.client?.enabled || !isStream(response)) {
        return;
      }
      try {
        if (await readToEnd(response.clone(), hub.signal)) {
          const endTimestamp = milliseconds();
          hub.topics.publish("fetch-body-resolved", { endTimestamp, response });
        }
      } catch {
        // A body that was already read cannot be copied.
      }
    },
  }));
  return hub.topics.subscribe("fetch-body-resolved", handler);
};
export const isRequest = (value: Detail): value is Detail & Request =>
  "Request" in globalThis && !isPrimitive(value) && value instanceof Request;
