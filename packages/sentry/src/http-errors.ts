import type { Client } from "./client.js";
import { inspect, isError } from "./detail.js";
import type { Detail } from "./detail.js";
import type { SentryEvent, StackFrame } from "./events.js";
import { markMechanism } from "./exceptions.js";
import { isRequest, watchFetch } from "./instrument-fetch.js";
import type { FetchSignal } from "./instrument-fetch.js";
import { watchXhr } from "./instrument-xhr.js";
import type { XhrSignal } from "./instrument-xhr.js";
import { leadingInteger } from "./numbers.js";
import type { Integration } from "./options.js";
import { filterValues, isOwnRequest } from "./urls.js";
import type { CollectBehavior } from "./urls.js";

type StatusRange = number | [number, number];
export interface HttpClientOptions {
  /** Status codes, or first and last codes, to report. */
  failedRequestStatusCodes?: StatusRange[];
  /** Addresses to report. */
  failedRequestTargets?: (string | RegExp)[];
}
type Headers = Record<string, string>;
interface Failure {
  error: Detail;
  kind: "fetch" | "xhr";
  method: string;
  requestHeaders: Headers | undefined;
  responseHeaders: Headers | undefined;
  status: number;
  url: string;
}

/** Calls inside this SDK between the page and the place that keeps the stack. */
const ownFrames = 2;

const sizeOf = (headers: Headers | undefined) => {
  const size = headers?.["Content-Length"] || headers?.["content-length"];
  return size ? leadingInteger(size) : undefined;
};
const send = (client: Client, failure: Failure) => {
  const { error, kind, method, status, url } = failure;
  const { requestHeaders, responseHeaders } = failure;
  const stack = isError(error) ? error.stack : undefined;
  const frames: StackFrame[] | undefined = stack
    ? client.getOptions().stackParser(stack, 0, ownFrames)
    : undefined;
  const message = `HTTP Client Error with status code: ${status}`;
  const event: SentryEvent = {
    contexts: {
      response: {
        body_size: sizeOf(responseHeaders),
        headers: responseHeaders,
        status_code: status,
      },
    },
    exception: {
      values: [
        {
          type: "Error",
          value: message,
          ...(frames && { stacktrace: { frames } }),
        },
      ],
    },
    message,
    request: { headers: requestHeaders, method, url },
  };
  markMechanism(event, { handled: false, type: `auto.http.client.${kind}` });
  client.hub.scope.captureEvent(event);
};

const collect = (
  read: () => Iterable<[string, string]>,
  behavior: CollectBehavior
) => {
  if (behavior === false) {
    return;
  }
  try {
    return filterValues(Object.fromEntries(read()), behavior);
  } catch {
    // The browser can refuse to show the headers of a failed request.
  }
};
const responseHeadersOf = (xhr: XMLHttpRequest) =>
  xhr
    .getAllResponseHeaders()
    .split("\r\n")
    .map((line): [string, string] => {
      const [key = "", value = ""] = line.split(": ");
      return [key, value];
    })
    .filter(([key, value]) => key && value);

const requestOf = ([input, init]: FetchSignal["args"]) => {
  const given = inspect(input);
  // A used body cannot be copied.
  return isRequest(given) && (!init || given.bodyUsed)
    ? given
    : new Request(input, init);
};

const isRange = (range: StatusRange): range is [number, number] =>
  Array.isArray(range);

/** Report requests that the server answered with an error. */
export const httpClientIntegration = (
  options: HttpClientOptions = {}
): Integration => ({
  name: "HttpClient",
  setup(client) {
    const { hub } = client;
    const { failedRequestStatusCodes: codes = [[500, 599]] } = options;
    const { failedRequestTargets: targets = [/.*/u] } = options;
    const wanted = (status: number, url: string) =>
      codes.some((range) =>
        isRange(range)
          ? status >= range[0] && status <= range[1]
          : status === range
      ) &&
      targets.some((target) =>
        target instanceof RegExp ? target.test(url) : url.includes(target)
      ) &&
      !isOwnRequest(client, url);
    const headers = () => client.getDataCollectionOptions().httpHeaders;
    const onFetch = (signal: FetchSignal) => {
      const { args, response, virtualError } = signal;
      if (response && wanted(response.status, response.url)) {
        const request = requestOf(args);
        send(client, {
          error: signal.error || inspect(virtualError),
          kind: "fetch",
          method: request.method,
          requestHeaders: collect(() => request.headers, headers().request),
          responseHeaders: collect(() => response.headers, headers().response),
          status: response.status,
          url: request.url,
        });
      }
    };
    const onXhr = ({ data, virtualError, xhr }: XhrSignal) => {
      if (virtualError && wanted(xhr.status, xhr.responseURL)) {
        send(client, {
          error: inspect(virtualError),
          kind: "xhr",
          method: data.method,
          requestHeaders: collect(
            () => Object.entries(data.request_headers),
            headers().request
          ),
          responseHeaders: collect(
            () => responseHeadersOf(xhr),
            headers().response
          ),
          status: xhr.status,
          url: xhr.responseURL,
        });
      }
    };
    const current = () => hub.client === client;
    watchFetch(hub, (signal) => current() && onFetch(signal));
    // The event must not contain a breadcrumb for its own request.
    watchXhr(hub, (signal) => current() && onXhr(signal), true);
  },
});
