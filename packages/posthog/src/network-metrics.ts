import { isCallable } from "@ownside/core/callable";
import { wrapMethod } from "@ownside/replay/patch";

import type { Host } from "./host.js";
import type { MetricDetails } from "./metrics.js";
import type { NetworkMetricsOptions } from "./options.js";
import { isOwnRequest } from "./own-requests.js";
import { parseUrl } from "./urls.js";
import type { Properties } from "./values.js";

const methods = new Set([
  "CONNECT",
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
  "TRACE",
]);
const ports = new Map([
  ["http:", 80],
  ["https:", 443],
]);
interface Recorder {
  histogram: (name: string, value: number, details: MetricDetails) => void;
}
interface Observed {
  method: string;
  url: string;
}
interface Result {
  error?: Error | undefined;
  status: number;
  started: number;
  /** A response without a status, such as an opaque one, is not an error. */
  answered?: boolean;
}

const isId = (part: string) =>
  /^\d+$/u.test(part) ||
  (part.length >= 8 && /^[0-9a-f-]*\d[0-9a-f-]*$/iu.test(part));
const templateOf = (path: string) =>
  path
    .split("/")
    .map((part) => (isId(part) ? ":id" : part))
    .join("/");
const describeUrl = (url: URL): Properties => ({
  "server.address": url.hostname.replace(/^\[(?<address>.*)\]$/u, "$<address>"),
  "server.port": Number(url.port) || ports.get(url.protocol),
  "url.scheme": url.protocol.slice(0, -1),
  "url.template": templateOf(url.pathname),
});
const errorType = ({ answered, error, status }: Result) => {
  if (status > 0) {
    return status >= 400 ? String(status) : undefined;
  }
  return answered ? undefined : error?.name || "_OTHER";
};
const describe = (request: Observed, url: URL | undefined, result: Result) => {
  const { method } = request;
  const known = methods.has(method);
  const error = errorType(result);
  return {
    "http.request.method": known ? method : "_OTHER",
    ...(!known && { "http.request.method_original": method }),
    ...(url && describeUrl(url)),
    ...(result.status > 0 && { "http.response.status_code": result.status }),
    ...(error && { "error.type": error }),
  };
};
const observed = (method: string, given: string): Observed => ({
  method: method.toUpperCase(),
  url: parseUrl(given)?.href ?? given,
});
/** A stream has no useful duration. */
const isStream = (type: string | null) =>
  type?.toLowerCase().startsWith("text/event-stream") ?? false;

/** Measure how long the page's own requests take. */
export const observeRequests = (host: Host, metrics: Recorder) => {
  const active = (): NetworkMetricsOptions | undefined => {
    const { network } = host.config.metrics ?? {};
    return network === true ? {} : network || undefined;
  };
  const report = (request: Observed, result: Result) => {
    const options = active();
    const url = parseUrl(request.url);
    if (!options || (url && !ports.has(url.protocol))) {
      return;
    }
    const durationMs = performance.now() - result.started;
    try {
      const { attributes, name = "http.client.request.duration" } = options;
      const title = isCallable(name) ? name(request) : name;
      if (title) {
        metrics.histogram(title, durationMs, {
          attributes: {
            ...describe(request, url, result),
            ...attributes?.(request, {
              durationMs,
              status: result.status || undefined,
            }),
          },
          unit: "ms",
        });
      }
    } catch (error) {
      host.log.error("A request could not be measured", String(error));
    }
  };

  const watch = async (
    response: Promise<Response>,
    request: Observed,
    started: number
  ) => {
    try {
      const { headers, status } = await response;
      if (!isStream(headers.get("content-type"))) {
        report(request, { answered: true, started, status });
      }
    } catch (error) {
      report(request, {
        error: error instanceof Error ? error : undefined,
        started,
        status: 0,
      });
    }
  };

  const stopFetch = wrapMethod(window, "fetch", (original) => {
    const replacement: typeof fetch = (input, init) => {
      const started = performance.now();
      const response = original.call(window, input, init);
      if (active() && !isOwnRequest()) {
        const isRequest = input instanceof Request;
        const method = init?.method ?? (isRequest ? input.method : "GET");
        const url = isRequest ? input.url : String(input);
        void watch(response, observed(method, url), started);
      }
      return response;
    };
    return replacement;
  });

  const requests = new WeakMap<XMLHttpRequest, Observed>();
  const { prototype } = XMLHttpRequest;
  const stopOpen = wrapMethod(prototype, "open", (original) => {
    const open = function open(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      isAsync = true,
      user?: string | null,
      secret?: string | null
    ) {
      if (!isOwnRequest()) {
        requests.set(this, observed(method, String(url)));
      }
      original.call(this, method, url, isAsync, user, secret);
    };
    return open;
  });
  const stopSend = wrapMethod(
    prototype,
    "send",
    (original) =>
      function send(this: XMLHttpRequest, body) {
        const request = requests.get(this);
        const lifetime = new AbortController();
        if (request && active()) {
          const started = performance.now();
          let streams = false;
          const { signal } = lifetime;
          const check = () => {
            streams ||= isStream(this.getResponseHeader("content-type"));
          };
          this.addEventListener(
            "readystatechange",
            () => {
              if (this.readyState === XMLHttpRequest.HEADERS_RECEIVED) {
                check();
              }
            },
            { signal }
          );
          this.addEventListener(
            "loadend",
            () => {
              lifetime.abort();
              check();
              if (!streams) {
                report(request, { started, status: this.status });
              }
            },
            { signal }
          );
        }
        try {
          original.call(this, body);
        } catch (error) {
          lifetime.abort();
          throw error;
        }
      }
  );
  return () => {
    stopFetch();
    stopOpen();
    stopSend();
  };
};
