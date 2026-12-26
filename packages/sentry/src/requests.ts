import type { Client } from "./client.js";
import { seconds } from "./clock.js";
import { inspect, isString, matchesAny } from "./detail.js";
import type { Attributes, BreadcrumbHint } from "./events.js";
import type { Hub } from "./hub.js";
import { isRequest, watchFetch } from "./instrument-fetch.js";
import type { FetchArgs, FetchSignal } from "./instrument-fetch.js";
import { watchXhr } from "./instrument-xhr.js";
import type { XhrSignal } from "./instrument-xhr.js";
import { names } from "./names.js";
import { leadingInteger } from "./numbers.js";
import { resourceAttributes, watchEntries } from "./performance-entries.js";
import type { Span } from "./quiet-span.js";
import { setHttpStatus } from "./span.js";
import { hasSentryBaggage } from "./trace.js";
import type { TraceData } from "./tracer.js";
import {
  domainOf,
  filterQuery,
  filterUrl,
  parseAddress,
  sanitizeAddress,
  shortenDataUrl,
  splitUrl,
  withoutQuery,
} from "./urls.js";

export interface RequestSpanDetails {
  headers?: Headers | undefined;
  error?: ReturnType<typeof inspect>;
}
export interface RequestOptions {
  traceFetch?: boolean;
  traceXHR?: boolean;
  /** Add connection timing from the browser's resource entries. */
  enableHTTPTimings?: boolean;
  shouldCreateSpanForRequest?: ((url: string) => boolean) | undefined;
  onRequestSpanStart?:
    | ((span: Span, details: RequestSpanDetails) => void)
    | undefined;
  onRequestSpanEnd?:
    | ((span: Span, details: RequestSpanDetails) => void)
    | undefined;
}

/** Send trace headers only to the page's own origin or to listed targets. */
export const shouldAttachHeaders = (
  target: string,
  targets: (string | RegExp)[] | undefined
) => {
  const url = URL.parse(target, location.href);
  if (!url) {
    return false;
  }
  const own = url.origin === location.origin;
  return targets
    ? matchesAny(url.href, targets) ||
        (own && matchesAny(url.pathname, targets))
    : own;
};

const toHeaders = (init: HeadersInit | undefined) => {
  try {
    return new Headers(init);
  } catch {
    // The request itself will fail with the same error.
  }
};
const headersOf = ([input, init]: FetchArgs) => {
  const request = inspect(input);
  const own =
    init?.headers ?? (isRequest(request) ? request.headers : undefined);
  return own && toHeaders(own);
};
const addToFetch = (args: FetchArgs, trace: TraceData) => {
  const header = trace["sentry-trace"];
  const given = headersOf(args);
  const headers = given ?? new Headers();
  if (!header || (!given && args[1]?.headers)) {
    return;
  }
  if (!headers.has("sentry-trace")) {
    headers.set("sentry-trace", header);
  }
  if (trace.traceparent && !headers.has("traceparent")) {
    headers.set("traceparent", trace.traceparent);
  }
  const baggage = headers.get("baggage");
  if (trace.baggage && !(baggage && hasSentryBaggage(baggage))) {
    headers.set(
      "baggage",
      baggage ? `${baggage},${trace.baggage}` : trace.baggage
    );
  }
  args[1] = { ...args[1], headers };
};
const addToXhr = (
  { data, xhr }: XhrSignal,
  { baggage, "sentry-trace": header, traceparent }: TraceData
) => {
  const present = data.request_headers;
  if (!header || present["sentry-trace"]) {
    return;
  }
  try {
    xhr.setRequestHeader("sentry-trace", header);
    if (traceparent && !present.traceparent) {
      xhr.setRequestHeader("traceparent", traceparent);
    }
    // Browsers join repeated headers, so the page's own baggage stays.
    if (baggage && !(present.baggage && hasSentryBaggage(present.baggage))) {
      xhr.setRequestHeader("baggage", baggage);
    }
  } catch {
    // The page did not open the request, so it cannot have headers.
  }
};

const timingWait = 300;
const notWatching = () => {
  // Replaced as soon as the entries are watched.
};
/** Wait briefly for the browser's timing entry and add it to the span. */
const addTimings = (span: Span, client: Client) => {
  const url = inspect(span.getSpanJSON().attributes[names.url]);
  if (!isString(url) || !url) {
    return;
  }
  let stop = notWatching;
  const stopLater = () => {
    setTimeout(() => stop(), 0);
  };
  let onFound = stopLater;
  if (client.streaming) {
    const end = span.end.bind(span);
    span.end = (time) => {
      const ended = time ?? seconds();
      let done = false;
      let forgetClose = notWatching;
      const finish = () => {
        if (!done) {
          done = true;
          forgetClose();
          stopLater();
          end(ended);
        }
      };
      const timer = setTimeout(finish, timingWait);
      forgetClose = client.on("close", () => clearTimeout(timer));
      onFound = () => {
        clearTimeout(timer);
        finish();
      };
    };
  }
  stop = watchEntries(client.hub, "resource", (entries) => {
    for (const entry of entries) {
      if (
        entry instanceof PerformanceResourceTiming &&
        ["fetch", "xmlhttprequest"].includes(entry.initiatorType) &&
        entry.name.endsWith(url)
      ) {
        span.setAttributes(resourceAttributes(entry));
        onFound();
      }
    }
  });
};

type RequestKey = FetchSignal["fetchData"] | XMLHttpRequest;
/** Create a span for each request and pass the trace on to the server. */
class RequestTracer {
  readonly #client: Client;
  readonly #hub: Hub;
  readonly #options: RequestOptions;
  readonly #spans = new WeakMap<RequestKey, Span>();
  constructor(client: Client, options: RequestOptions) {
    this.#client = client;
    this.#hub = client.hub;
    this.#options = options;
    if (options.traceFetch ?? true) {
      watchFetch(this.#hub, (signal) => this.#onFetch(signal));
    }
    if (options.traceXHR ?? true) {
      watchXhr(this.#hub, (signal) => this.#onXhr(signal));
    }
  }
  #wanted(url: string) {
    return (
      this.#hub.tracer.enabled &&
      (this.#options.shouldCreateSpanForRequest?.(url) ?? true)
    );
  }
  #filter(url: string) {
    return filterUrl(
      url,
      this.#client.getDataCollectionOptions().urlQueryParams
    );
  }
  #query(text: string | undefined) {
    const { urlQueryParams } = this.#client.getDataCollectionOptions();
    return filterQuery(text?.replace(/^\?/u, ""), urlQueryParams) || undefined;
  }

  #start(
    key: RequestKey,
    url: string,
    wanted: boolean,
    span: { name: string; attributes: Attributes }
  ) {
    const { scope, tracer } = this.#hub;
    const hasParent = scope.span !== undefined;
    const emits = hasParent || this.#client.streaming;
    const created =
      wanted && emits ? tracer.startInactive(span) : tracer.quiet(scope);
    if (wanted && !emits) {
      this.#client.recordDroppedEvent("no_parent_span", "span");
    }
    this.#spans.set(key, created);
    const { propagateTraceparent, tracePropagationTargets } =
      this.#client.getOptions();
    const skip = created.dropReason === "ignored" && hasParent;
    const trace = shouldAttachHeaders(url, tracePropagationTargets)
      ? tracer.traceData({
          propagateTraceparent,
          span: tracer.enabled && emits && !skip ? created : undefined,
        })
      : undefined;
    return { span: created, trace };
  }
  #finishStart(span: Span, headers: Headers | undefined) {
    if (this.#options.enableHTTPTimings ?? true) {
      addTimings(span, this.#client);
    }
    this.#options.onRequestSpanStart?.(span, { headers });
  }

  #onFetch(signal: FetchSignal) {
    if (!this.#client.enabled) {
      return;
    }
    const { args, endTimestamp, fetchData } = signal;
    const wanted = this.#wanted(fetchData.url);
    if (endTimestamp) {
      const span = this.#spans.get(fetchData);
      this.#spans.delete(fetchData);
      if (span && wanted) {
        this.#endFetch(span, signal);
      }
      return;
    }
    const headers = headersOf(args);
    const { span, trace } = this.#start(
      fetchData,
      fetchData.url,
      wanted,
      this.#describeFetch(signal)
    );
    fetchData["__span"] = span.spanContext().spanId;
    if (trace) {
      addToFetch(args, trace);
    }
    this.#client.emit("beforeOutgoingRequestSpan", span, {
      input: inspect(args),
      startTimestamp: signal.startTimestamp,
    });
    const full = URL.parse(fetchData.url, location.origin);
    span.setAttributes({
      [names.serverAddress]: full?.host,
      [names.url]: full ? this.#filter(shortenDataUrl(full.href)) : undefined,
    });
    this.#finishStart(span, headers);
  }
  #describeFetch({ fetchData: { method, url } }: FetchSignal) {
    const domain = domainOf(url, location.origin);
    const data = url.startsWith("data:");
    const address = data ? undefined : parseAddress(url);
    const attributes: Attributes = {
      [names.domain]: domain,
      [names.method]: method,
      [names.op]: "http.client",
      [names.origin]: "auto.http.browser",
      [names.url]: this.#filter(shortenDataUrl(url)),
      type: "fetch",
    };
    if (address) {
      const { hash, port, search } = address.url;
      if (!address.relative) {
        attributes[names.serverPort] = port ? Number(port) : undefined;
      }
      attributes[names.query] = this.#query(search);
      attributes[names.fragment] = hash.slice(1) || undefined;
    }
    const path = data ? shortenDataUrl(url) : sanitizeAddress(url);
    const streamed = domain && !data ? `${method} ${domain}` : method;
    return {
      attributes,
      name: this.#client.streaming ? streamed : `${method} ${path}`,
    };
  }
  #endFetch(span: Span, { error, response }: FetchSignal) {
    if (response) {
      setHttpStatus(span, response.status);
      const size = leadingInteger(response.headers.get("content-length") ?? "");
      if (size > 0) {
        span.setAttribute(names.responseSize, size);
      }
    } else if (error) {
      span.setStatus({ code: 2, message: "internal_error" });
    }
    span.end();
    this.#options.onRequestSpanEnd?.(span, {
      error,
      headers: response?.headers,
    });
  }

  #onXhr(signal: XhrSignal) {
    if (!this.#client.enabled) {
      return;
    }
    const { data, endTimestamp, xhr } = signal;
    const { method, status_code, url } = data;
    if (method === "POST" && url.includes("sentry_key")) {
      return;
    }
    const wanted = this.#wanted(url);
    if (endTimestamp) {
      const span = this.#spans.get(xhr);
      this.#spans.delete(xhr);
      if (span && wanted && status_code !== undefined) {
        setHttpStatus(span, status_code);
        span.end();
        this.#options.onRequestSpanEnd?.(span, {
          headers: toHeaders(
            xhr
              .getAllResponseHeaders()
              .split("\r\n")
              .filter(Boolean)
              .map((line): [string, string] => {
                const [name = "", ...value] = line.split(": ");
                return [name, value.join(": ")];
              })
          ),
        });
      }
      return;
    }
    const { span, trace } = this.#start(
      xhr,
      url,
      wanted,
      this.#describeXhr(method, url)
    );
    if (trace) {
      addToXhr(signal, trace);
    }
    const hint: BreadcrumbHint = {
      startTimestamp: signal.startTimestamp,
      xhr,
    };
    this.#client.emit("beforeOutgoingRequestSpan", span, hint);
    this.#finishStart(span, toHeaders(data.request_headers));
  }
  #describeXhr(method: string, url: string) {
    const full = URL.parse(url, location.origin)?.href;
    const { hash, host, query } = splitUrl(full ?? url);
    const domain = domainOf(full ?? url);
    return {
      attributes: {
        [names.domain]: domain,
        [names.fragment]: hash.slice(1) || undefined,
        [names.method]: method,
        [names.op]: "http.client",
        [names.origin]: "auto.http.browser",
        [names.query]: this.#query(query),
        [names.serverAddress]: host?.replace(/^.*@/u, ""),
        [names.url]: full && this.#filter(shortenDataUrl(full)),
        type: "xhr",
      },
      name: this.#client.streaming
        ? `${method}${domain ? ` ${domain}` : ""}`
        : `${method} ${shortenDataUrl(withoutQuery(url))}`,
    };
  }
}

export const traceRequests = (client: Client, options: RequestOptions) =>
  new RequestTracer(client, options);
