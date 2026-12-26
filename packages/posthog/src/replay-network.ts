import { wrapMethod } from "@ownside/replay/patch";
import type { Json } from "@ownside/replay/protocol";
import type { RecorderPlugin } from "@ownside/replay/record";

import type { Config, NetworkRequestRecord } from "./options.js";
import { isOwnRequest } from "./own-requests.js";
import {
  deniedHost,
  hideSecretBody,
  hideSecretHeaders,
  largestBody,
  limitBody,
  recordsBody,
  requestMask,
} from "./replay-privacy.js";
import type { PayloadRule } from "./replay-privacy.js";
import type { Router } from "./router.js";
import { parseUrl } from "./urls.js";
import { parseJson, recordOf, stringify } from "./values.js";

type View = Window & typeof globalThis;
type Headers = Record<string, string>;

const requestKinds = new Set(["fetch", "xmlhttprequest"]);
const observedTypes = ["first-input", "navigation", "paint", "resource"];
const ownPaths = ["/s/", "/e/", "/i/", "/api/conversations/v1/widget/"];
const tooLarge = `[SessionReplay] Body too large to record (> ${largestBody} bytes)`;
const timedOut = "[SessionReplay] Timeout while trying to read body";
const unreadable = "[SessionReplay] Failed to read body";

export interface NetworkCapture {
  config: Config;
  router: Router;
  headers: PayloadRule | undefined;
  bodies: PayloadRule | undefined;
  /** Report the page load and every resource, not only fetch and XMLHttpRequest. */
  timing: boolean;
}

interface Exchange {
  method: string;
  url: string;
  kind: "fetch" | "xmlhttprequest";
  started?: number;
  ended?: number;
  status?: number | undefined;
  requestHeaders?: Headers;
  requestBody?: string | null;
  responseHeaders?: Headers;
  responseBody?: string | null;
}

const wait = (delay: number) => {
  const { promise, resolve } = Promise.withResolvers<string>();
  setTimeout(() => resolve(timedOut), delay);
  return promise;
};
const isResource = (
  entry: PerformanceEntry
): entry is PerformanceResourceTiming =>
  entry.entryType === "resource" || entry.entryType === "navigation";
const isText = (
  body: XMLHttpRequestBodyInit | Document | null
): body is string => Object.prototype.toString.call(body) === "[object String]";

const formText = (body: FormData | URLSearchParams) =>
  [...body]
    .map(([name, value]) => {
      const text = value instanceof File ? value.name : value;
      return `${encodeURIComponent(name)}=${encodeURIComponent(text)}`;
    })
    .join("&");
/** Describe what a script passed to `send`, or what a response contained. */
const bodyText = (
  body: XMLHttpRequestBodyInit | Document | null,
  url: string
) => {
  if (body === null || body === undefined) {
    return null;
  }
  const denied = deniedHost(url);
  if (denied) {
    return `${denied} is in deny list`;
  }
  if (isText(body)) {
    return body;
  }
  if (body instanceof Document) {
    return body.textContent;
  }
  if (body instanceof FormData || body instanceof URLSearchParams) {
    return formText(body);
  }
  return JSON.stringify(body);
};
/** Stop reading. A stream that failed cannot be cancelled, which is fine. */
const release = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
  try {
    await reader.cancel();
  } catch {
    // Nothing is left to release.
  }
};
/** Read a body in parts, and stop as soon as it is too large. */
const readParts = async (
  body: ReadableStream<Uint8Array>,
  limit: Promise<string>
) => {
  const reader = body.getReader();
  const read = async () => {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- Parts of a stream come one after another.
      const { done, value } = await reader.read();
      if (done) {
        return text + decoder.decode();
      }
      size += value.byteLength;
      if (size > largestBody) {
        return tooLarge;
      }
      text += decoder.decode(value, { stream: true });
    }
  };
  try {
    return await Promise.race([read(), limit]);
  } catch (error) {
    return `${unreadable}: ${String(error)}`;
  } finally {
    void release(reader);
  }
};
const readMessage = async (message: Request | Response, url: string) => {
  const denied = deniedHost(url);
  if (denied) {
    return `${denied} is in deny list`;
  }
  if (Number(message.headers.get("content-length")) > largestBody) {
    return tooLarge;
  }
  const copy = message.clone();
  if (copy.body) {
    return await readParts(copy.body, wait(500));
  }
  // Some browsers do not offer the body of a request as a stream.
  const read = async () => {
    try {
      return await copy.text();
    } catch (error) {
      return `${unreadable}: ${String(error)}`;
    }
  };
  return await Promise.race([read(), wait(500)]);
};
const responseText = async (response: Response, url: string) => {
  const type = response.headers.get("Content-Type")?.toLowerCase();
  if (response.headers.get("Transfer-Encoding") === "chunked") {
    return "Chunked Transfer-Encoding is not supported";
  }
  if (type?.startsWith("video/") || type?.startsWith("audio/")) {
    return `Content-Type ${type} is not supported`;
  }
  return await readMessage(response, url);
};

const typeOf = (headers: Headers) =>
  Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "content-type"
  )?.[1];
const parseHeaders = (text: string): Headers =>
  Object.fromEntries(
    text
      .trim()
      .split(/[\r\n]+/u)
      .filter(Boolean)
      .map((line): [string, string] => {
        const [name = "", ...rest] = line.split(": ");
        return [name, rest.join(": ")];
      })
  );

/** Leave out PostHog's own requests, and clean what remains. */
const createCleaner = ({ config, router }: NetworkCapture) => {
  const base = config.api_host.startsWith("http")
    ? (parseUrl(config.api_host)?.pathname ?? "")
    : config.api_host;
  const prefix = base.replace(/\/$/u, "");
  const isOwn = (url: string) => {
    const path = parseUrl(url)?.pathname.replace(prefix, "") ?? "";
    return (
      router.isIngestion(url) || ownPaths.some((own) => path.startsWith(own))
    );
  };
  return (record: NetworkRequestRecord): NetworkRequestRecord | undefined => {
    if (isOwn(record.name)) {
      return;
    }
    const cleaned = { ...record };
    for (const [headers, body, side] of [
      ["requestHeaders", "requestBody", "Request"],
      ["responseHeaders", "responseBody", "Response"],
    ] as const) {
      const sent = cleaned[headers];
      if (cleaned[body]) {
        cleaned[body] = limitBody(cleaned[body], side, sent) ?? null;
      }
      if (sent) {
        cleaned[headers] = hideSecretHeaders(sent);
      }
    }
    const mask = requestMask(config.session_recording);
    if (mask) {
      const masked = mask(cleaned) ?? undefined;
      if (masked || !cleaned.isInitial) {
        return masked;
      }
      const { duration, endTime, entryType, startTime, timeOrigin, timestamp } =
        cleaned;
      return {
        duration,
        endTime,
        entryType,
        isInitial: true,
        name: "",
        startTime,
        timeOrigin,
        timestamp,
      };
    }
    for (const [body, side] of [
      ["requestBody", "Request"],
      ["responseBody", "Response"],
    ] as const) {
      if (cleaned[body]) {
        cleaned[body] = hideSecretBody(cleaned[body], side) ?? null;
      }
    }
    return cleaned;
  };
};

const periodOf = (entry?: PerformanceEntry, exchange?: Exchange) => ({
  end: entry && isResource(entry) ? entry.responseEnd : exchange?.ended,
  start: entry?.startTime ?? exchange?.started,
});
const rounded = (time: number | undefined) =>
  time === undefined ? undefined : Math.round(time);

/** Record requests in the form that PostHog's player reads. */
export const networkCapture = (settings: NetworkCapture): RecorderPlugin => ({
  name: "rrweb/network@1",
  start(emit, view: View) {
    const { bodies, headers: headerRule, timing } = settings;
    const clean = createCleaner(settings);
    const lifetime = new AbortController();

    const describe = (
      entry: PerformanceEntry | undefined,
      exchange?: Exchange,
      isInitial?: true
    ): NetworkRequestRecord[] => {
      const resource = entry && isResource(entry) ? entry : undefined;
      const { end, start } = periodOf(entry, exchange);
      const timeOrigin = Math.floor(Date.now() - view.performance.now());
      const timestamp = Math.floor(timeOrigin + (start ?? 0));
      const details = recordOf(entry?.toJSON());
      const {
        ended: _end,
        kind,
        started: _start,
        url,
        ...rest
      } = exchange ?? {};
      const record: NetworkRequestRecord = {
        ...details,
        entryType: entry?.entryType ?? "",
        name: entry?.name ?? url ?? "",
        ...rest,
        endTime: rounded(end),
        initiatorType: kind ?? resource?.initiatorType,
        isInitial,
        startTime: rounded(start),
        timeOrigin,
        timestamp,
      };
      if (!entry) {
        Reflect.deleteProperty(record, "entryType");
      }
      const timings = resource?.serverTiming ?? [];
      return [
        record,
        ...timings.map(({ duration, name }) => ({
          duration,
          entryType: "serverTiming",
          name,
          startTime: Math.round(entry?.startTime ?? 0),
          timeOrigin,
          timestamp,
        })),
      ];
    };
    const report = (records: NetworkRequestRecord[], isInitial = false) => {
      if (lifetime.signal.aborted) {
        return;
      }
      let hidden = false;
      const kept = records.flatMap((record) => {
        const isDetail = record.entryType === "serverTiming";
        if (isDetail && hidden) {
          return [];
        }
        let cleaned: NetworkRequestRecord | undefined;
        try {
          cleaned = clean(record);
        } catch {
          // A failing filter must not let an unfiltered request through.
        }
        if (!isDetail) {
          hidden = !cleaned || (Boolean(cleaned.isInitial) && !cleaned.name);
        }
        return cleaned ? [cleaned] : [];
      });
      if (kept.length > 0) {
        // SAFETY: Records hold only text, numbers, flags, null and header records.
        const requests = parseJson(stringify(kept)) as Json;
        emit(isInitial ? { isInitial: true, requests } : { requests });
      }
    };

    const watchTiming = () => {
      const loaded = view.document.readyState === "complete";
      const initial = view.performance
        .getEntries()
        .filter(isResource)
        .filter((entry) =>
          entry.entryType === "navigation"
            ? loaded && entry.toJSON().loadEventEnd > 0
            : timing
        );
      report(
        initial.flatMap((entry) => describe(entry, undefined, true)),
        true
      );
      const observer = new view.PerformanceObserver((list) => {
        const entries = list
          .getEntries()
          .filter(isResource)
          .filter(
            ({ entryType, initiatorType }) =>
              entryType === "navigation" ||
              !(headerRule || bodies) ||
              !requestKinds.has(initiatorType)
          );
        report(entries.flatMap((entry) => describe(entry)));
      });
      const supported = PerformanceObserver.supportedEntryTypes;
      observer.observe({
        entryTypes: observedTypes.filter((type) => supported.includes(type)),
      });
      return () => observer.disconnect();
    };

    /** The browser adds its timing entry some time after the response. */
    const finish = async (exchange: Exchange) => {
      for (let attempt = 0; attempt <= 10; attempt += 1) {
        const entry = view.performance
          .getEntriesByName(exchange.url)
          .filter(isResource)
          .findLast(
            ({ initiatorType, startTime }) =>
              initiatorType === exchange.kind &&
              startTime >= (exchange.started ?? 0) &&
              startTime <= (exchange.ended ?? Number.POSITIVE_INFINITY)
          );
        if (entry || lifetime.signal.aborted) {
          report(describe(entry, exchange));
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- Each attempt waits longer for the entry.
        await wait(50 * attempt);
      }
      report(describe(undefined, exchange));
    };

    const watchXhr = () => {
      const exchanges = new WeakMap<XMLHttpRequest, Exchange>();
      const complete = (xhr: XMLHttpRequest) => {
        const exchange = exchanges.get(xhr);
        if (!exchange || xhr.status === 0) {
          return;
        }
        exchange.ended = view.performance.now();
        exchange.status = xhr.status;
        const received = parseHeaders(xhr.getAllResponseHeaders());
        if (headerRule?.response) {
          exchange.responseHeaders = received;
        }
        if (
          bodies &&
          recordsBody(bodies.response, typeOf(received), exchange.url)
        ) {
          exchange.responseBody = bodyText(xhr.response, exchange.url);
        }
        void finish(exchange);
      };
      const { prototype } = view.XMLHttpRequest;
      const stops = [
        wrapMethod(prototype, "open", (original) => {
          const open = function open(
            this: XMLHttpRequest,
            method: string,
            url: string | URL,
            isAsync = true,
            user?: string | null,
            secret?: string | null
          ) {
            if (!exchanges.has(this)) {
              this.addEventListener("load", () => complete(this));
            }
            exchanges.set(this, {
              kind: "xmlhttprequest",
              method,
              requestHeaders: {},
              url: new URL(url, document.baseURI).href,
            });
            original.call(this, method, url, isAsync, user, secret);
          };
          return open;
        }),
        wrapMethod(
          prototype,
          "setRequestHeader",
          (original) =>
            function setRequestHeader(this: XMLHttpRequest, name, value) {
              Object.assign(exchanges.get(this)?.requestHeaders ?? {}, {
                [name]: value,
              });
              original.call(this, name, value);
            }
        ),
        wrapMethod(
          prototype,
          "send",
          (original) =>
            function send(this: XMLHttpRequest, body) {
              const exchange = exchanges.get(this);
              if (exchange) {
                const { requestHeaders: sent = {}, url } = exchange;
                if (bodies && recordsBody(bodies.request, typeOf(sent), url)) {
                  exchange.requestBody = bodyText(body ?? null, url);
                }
                if (!headerRule?.request) {
                  Reflect.deleteProperty(exchange, "requestHeaders");
                }
                exchange.started = view.performance.now();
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
        if (isOwnRequest()) {
          return send();
        }
        let request: Request;
        try {
          request = new Request(
            input instanceof Request ? input.clone() : input,
            init
          );
        } catch {
          return send();
        }
        const { method, url } = request;
        const exchange: Exchange = {
          kind: "fetch",
          method,
          started: view.performance.now(),
          url,
        };
        if (headerRule?.request) {
          exchange.requestHeaders = Object.fromEntries(request.headers);
        }
        const type = request.headers.get("content-type");
        const streams = init?.body instanceof ReadableStream;
        const sentBody =
          !streams && bodies && recordsBody(bodies.request, type, url)
            ? readMessage(request, url)
            : undefined;
        const complete = async (response?: Response) => {
          exchange.ended = view.performance.now();
          exchange.status = response?.status;
          if (response && headerRule?.response) {
            exchange.responseHeaders = Object.fromEntries(response.headers);
          }
          const kind = response?.headers.get("content-type");
          const received =
            response && bodies && recordsBody(bodies.response, kind, url)
              ? responseText(response, url)
              : undefined;
          if (sentBody) {
            exchange.requestBody = await sentBody;
          }
          if (received) {
            exchange.responseBody = await received;
          }
          await finish(exchange);
        };
        try {
          const response = await send();
          void complete(response);
          return response;
        } catch (error) {
          void complete();
          throw error;
        }
      });

    const stops = [watchTiming()];
    if (headerRule || bodies) {
      stops.push(watchXhr(), watchFetch());
    }
    return () => {
      lifetime.abort();
      for (const stop of stops) {
        stop();
      }
    };
  },
});
