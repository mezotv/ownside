import { wrapMethod } from "./patch.js";
import type { Json } from "./protocol.js";
import type { RecorderPlugin } from "./record.js";

type Rules = readonly (string | RegExp)[];
/** One request. Times are in ms and relative to `timeOrigin`. */
export interface NetworkRequest {
  endTime?: number | undefined;
  initiatorType: string;
  method?: string | undefined;
  requestBody?: string | null | undefined;
  requestHeaders?: Record<string, string> | undefined;
  responseBody?: string | null | undefined;
  responseHeaders?: Record<string, string> | undefined;
  startTime?: number | undefined;
  status?: number | undefined;
  timeOrigin: number;
  url: string;
}
export interface NetworkPluginOptions {
  /** Return true to leave a request out. */
  ignore?: ((request: NetworkRequest) => boolean) | undefined;
  ignoreUrls?: Rules | undefined;
  /** Resource types to record. Every type is recorded without it. */
  initiatorTypes?: readonly string[] | undefined;
  /** Largest body in characters. Defaults to 1 MiB. */
  maximumBody?: number | undefined;
  name: string;
  /** Lower case names. No header is recorded without them. */
  recordHeaders?: { request?: string[]; response?: string[] } | undefined;
  /** Addresses whose bodies are recorded. No body is recorded without them. */
  recordBodyUrls?: { request?: Rules; response?: Rules } | undefined;
  /** Include what loaded before recording started. */
  recordInitialRequests?: boolean | undefined;
  /** Clean each address before it is reported. */
  sanitizeUrl?: ((url: string) => string) | undefined;
}
interface Observed {
  ended?: number;
  method: string;
  requestBody?: string | null;
  requestHeaders: Record<string, string>;
  responseBody?: string | null;
  responseHeaders?: Record<string, string>;
  started: number;
  status?: number | undefined;
  url: string;
}
type View = Window & typeof globalThis;

const defaultTypes = [
  "audio",
  "beacon",
  "body",
  "css",
  "early-hint",
  "embed",
  "fetch",
  "frame",
  "iframe",
  "icon",
  "image",
  "img",
  "input",
  "link",
  "navigation",
  "object",
  "ping",
  "script",
  "track",
  "video",
  "xmlhttprequest",
];
const matches = (url: string, rules: Rules = []) =>
  rules.some((rule) => url.search(rule) !== -1);
const wait = (delay: number) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  setTimeout(() => resolve(null), delay);
  return promise;
};
const selectHeaders = (
  headers: Iterable<readonly [string, string]>,
  names: string[] = []
) =>
  Object.fromEntries(
    [...headers].filter(([name]) => names.includes(name.toLowerCase()))
  );
const isText = (
  value: XMLHttpRequestBodyInit | Document | null
): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

const isResource = (
  entry: PerformanceEntry
): entry is PerformanceResourceTiming =>
  entry.entryType === "resource" || entry.entryType === "navigation";

/** Record the requests of a page with their timing, and headers or bodies on request. */
export const networkPlugin = ({
  ignore,
  ignoreUrls,
  initiatorTypes = defaultTypes,
  maximumBody = 1_048_576,
  name,
  recordBodyUrls = {},
  recordHeaders = {},
  recordInitialRequests = false,
  sanitizeUrl = (url) => url,
}: NetworkPluginOptions): RecorderPlugin => {
  const shorten = (text: string) =>
    text.length > maximumBody
      ? `${text.slice(0, maximumBody)}... [truncated]`
      : text;
  const bodyText = (body: XMLHttpRequestBodyInit | Document | null) => {
    if (body === null) {
      return null;
    }
    if (isText(body)) {
      return shorten(body);
    }
    if (body instanceof Document) {
      return shorten(body.textContent ?? "");
    }
    if (body instanceof FormData || body instanceof URLSearchParams) {
      const pairs = [...body].map(([key, value]): [string, string] => [
        key,
        String(value),
      ]);
      return shorten(String(new URLSearchParams(pairs)));
    }
    try {
      return shorten(JSON.stringify(body));
    } catch {
      return "Failed to read body";
    }
  };
  /** Read a copy, but no more of it than is recorded and never for long. */
  const readBody = async (
    copy: () => Request | Response,
    lifetime: AbortSignal
  ) => {
    const expired = AbortSignal.timeout(500);
    const ended = AbortSignal.any([expired, lifetime]);
    try {
      const message = copy();
      if (!message.body) {
        return shorten(await message.text());
      }
      const reader = message.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      // Cancelling ends a pending read. The page keeps its own copy.
      const cancel = async () => {
        try {
          await reader.cancel();
        } catch {
          // The stream has already failed.
        }
      };
      ended.addEventListener("abort", cancel);
      let text = "";
      while (!ended.aborted && text.length <= maximumBody) {
        // oxlint-disable-next-line no-await-in-loop -- The parts of a stream arrive in order.
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        text += value;
      }
      ended.removeEventListener("abort", cancel);
      cancel();
      return expired.aborted
        ? "Timeout while trying to read body"
        : shorten(text);
    } catch (error) {
      return `Failed to read body: ${sanitizeUrl(String(error))}`;
    }
  };

  return {
    name,
    start(emit, view: View) {
      const lifetime = new AbortController();
      const timeOrigin = () => Math.round(Date.now() - view.performance.now());
      const report = (requests: NetworkRequest[], isInitial = false) => {
        const kept = requests.filter(
          (request) => !matches(request.url, ignoreUrls) && !ignore?.(request)
        );
        if (lifetime.signal.aborted || (kept.length === 0 && !isInitial)) {
          return;
        }
        const cleaned = kept.map(
          (request): Json =>
            // SAFETY: Removing undefined members leaves only text, numbers and header records.
            Object.fromEntries(
              Object.entries({
                ...request,
                url: sanitizeUrl(request.url),
              }).filter(([, value]) => value !== undefined)
            ) as Json
        );
        emit({ requests: cleaned, ...(isInitial && { isInitial: true }) });
      };
      const describe = (entry: PerformanceResourceTiming): NetworkRequest => ({
        endTime: Math.round(entry.responseEnd),
        initiatorType: entry.initiatorType,
        startTime: Math.round(entry.startTime),
        status: "responseStatus" in entry ? entry.responseStatus : undefined,
        timeOrigin: timeOrigin(),
        url: entry.name,
      });
      const isSelected = (entry: PerformanceResourceTiming) =>
        initiatorTypes.includes(entry.initiatorType);

      /** Browsers add the timing entry some time after the response. */
      const reportTimed = async (kind: string, observed: Observed) => {
        for (
          let attempt = 0;
          !lifetime.signal.aborted && attempt <= 10;
          attempt += 1
        ) {
          const entry = view.performance
            .getEntriesByName(observed.url)
            .filter(isResource)
            .findLast(
              ({ initiatorType, startTime }) =>
                initiatorType === kind &&
                startTime >= observed.started &&
                startTime <= (observed.ended ?? Number.POSITIVE_INFINITY)
            );
          if (entry) {
            const { ended: _ended, started: _started, ...details } = observed;
            report([{ ...describe(entry), ...details, url: entry.name }]);
            return;
          }
          // oxlint-disable-next-line no-await-in-loop -- Each attempt waits longer for the entry.
          await wait(50 * attempt);
        }
      };

      const watchResources = () => {
        if (recordInitialRequests) {
          const loaded = view.performance.getEntries().filter(isResource);
          report(
            loaded
              .filter(
                (entry) => entry.entryType === "navigation" || isSelected(entry)
              )
              .map(describe),
            true
          );
        }
        const observer = new view.PerformanceObserver((list) => {
          const entries = list
            .getEntries()
            .filter(isResource)
            .filter(
              (entry) =>
                entry.entryType === "resource" &&
                isSelected(entry) &&
                !["fetch", "xmlhttprequest"].includes(entry.initiatorType)
            );
          report(entries.map(describe));
        });
        observer.observe({ entryTypes: ["navigation", "resource"] });
        return () => observer.disconnect();
      };

      const watchXhr = () => {
        const requests = new WeakMap<XMLHttpRequest, Observed>();
        const finish = (xhr: XMLHttpRequest, observed: Observed) => {
          observed.ended = view.performance.now();
          observed.status = xhr.status;
          observed.responseHeaders = selectHeaders(
            xhr
              .getAllResponseHeaders()
              .trim()
              .split(/[\r\n]+/u)
              .filter((line) => line.includes(": "))
              .map((line): [string, string] => {
                const split = line.indexOf(": ");
                return [line.slice(0, split), line.slice(split + 2)];
              }),
            recordHeaders.response
          );
          if (matches(observed.url, recordBodyUrls.response)) {
            observed.responseBody = bodyText(xhr.response);
          }
          reportTimed("xmlhttprequest", observed);
        };
        const { prototype } = view.XMLHttpRequest;
        const stops = [
          wrapMethod(prototype, "open", (original) => {
            const open = function open(
              this: XMLHttpRequest,
              method: string,
              url: string | URL,
              ...rest: [boolean?, (string | null)?, (string | null)?]
            ) {
              const observed: Observed = {
                method: method.toUpperCase(),
                requestHeaders: {},
                started: 0,
                url: new URL(url, document.baseURI).href,
              };
              if (!requests.has(this)) {
                this.addEventListener("loadend", () => {
                  const current = requests.get(this);
                  if (current) {
                    finish(this, current);
                  }
                });
              }
              requests.set(this, observed);
              const [isAsync = true, user, secret] = rest;
              original.call(this, method, url, isAsync, user, secret);
            };
            return open;
          }),
          wrapMethod(
            prototype,
            "setRequestHeader",
            (original) =>
              function setRequestHeader(this: XMLHttpRequest, header, value) {
                Object.assign(
                  requests.get(this)?.requestHeaders ?? {},
                  selectHeaders([[header, value]], recordHeaders.request)
                );
                original.call(this, header, value);
              }
          ),
          wrapMethod(
            prototype,
            "send",
            (original) =>
              function send(this: XMLHttpRequest, body) {
                const observed = requests.get(this);
                if (observed) {
                  if (matches(observed.url, recordBodyUrls.request)) {
                    observed.requestBody = bodyText(body ?? null);
                  }
                  observed.started = view.performance.now();
                }
                original.call(this, body);
              }
          ),
        ];
        return () => {
          for (const stop of stops) {
            stop();
          }
        };
      };

      const watchFetch = () =>
        wrapMethod(view, "fetch", (original) => async (input, init) => {
          const send = () => original.call(view, input, init);
          let request: Request;
          let body: Promise<string> | undefined;
          try {
            // Copying the body of a request, or a stream, would hold on to the upload.
            request =
              input instanceof Request
                ? new Request(input.url, {
                    headers: init?.headers ?? input.headers,
                    method: init?.method ?? input.method,
                  })
                : new Request(input, init);
            if (
              matches(request.url, recordBodyUrls.request) &&
              !(init?.body instanceof ReadableStream)
            ) {
              const upload =
                input instanceof Request
                  ? new Request(input.clone(), init)
                  : request;
              body = readBody(() => upload, lifetime.signal);
            }
          } catch {
            return send();
          }
          const observed: Observed = {
            method: request.method,
            requestHeaders: selectHeaders(
              request.headers,
              recordHeaders.request
            ),
            started: view.performance.now(),
            url: request.url,
          };
          const response = await send();
          observed.ended = view.performance.now();
          observed.status = response.status;
          observed.responseHeaders = selectHeaders(
            response.headers,
            recordHeaders.response
          );
          const answer = matches(request.url, recordBodyUrls.response)
            ? readBody(() => response.clone(), lifetime.signal)
            : undefined;
          const complete = async () => {
            if (body) {
              observed.requestBody = await body;
            }
            if (answer) {
              observed.responseBody = await answer;
            }
            await reportTimed("fetch", observed);
          };
          complete();
          return response;
        });

      const stops = [watchResources()];
      if (initiatorTypes.includes("xmlhttprequest")) {
        stops.push(watchXhr());
      }
      if (initiatorTypes.includes("fetch")) {
        stops.push(watchFetch());
      }
      return () => {
        lifetime.abort();
        for (const stop of stops) {
          stop();
        }
      };
    },
  };
};
