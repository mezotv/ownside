import { quietly as ignoreFailure } from "@ownside/core/async";
import { wrapMethod } from "@ownside/replay/patch";

import type { Body, Headers } from "./network-values.js";

/** One finished request of the page. */
export interface ObservedRequest {
  body: Body;
  duration: number;
  endTime: number;
  /** Undefined when the caller passed no options. */
  headers: Headers | undefined;
  method: string | undefined;
  /** Read the response text. Call it at once, before the page reads the response. */
  readResponse: () => Promise<string | null>;
  responseHeaders: Headers | undefined;
  responseSize: number | undefined;
  startTime: number;
  status: number | undefined;
  type: "fetch" | "xhr";
  url: string;
}
type Listener = (request: ObservedRequest) => void;
const readTimeout = 500;
/** Longer replies are not read. The reports of a page need far less. */
const maximumBody = 1_000_000;

const startTimer = () => {
  const startTime = Date.now();
  const start = performance.now();
  return () => {
    const duration = Math.floor(performance.now() - start);
    return { duration, endTime: startTime + duration, startTime };
  };
};
const sizeOf = (text: string | null | undefined) =>
  text ? Math.trunc(Number(text)) : undefined;
const headersOf = (headers: HeadersInit | undefined): Headers => {
  if (headers instanceof globalThis.Headers) {
    return Object.fromEntries(headers);
  }
  return Array.isArray(headers) ? Object.fromEntries(headers) : (headers ?? {});
};
/** Read the text of a copy. A body that is too long or too slow is dropped. */
const readSoon = async (response: Response) => {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let isLate = false;
  const stop = () => ignoreFailure(Promise.resolve(reader?.cancel()));
  const timer = setTimeout(() => {
    isLate = true;
    stop();
  }, readTimeout);
  try {
    reader = response.clone().body?.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    const isDone = async (): Promise<boolean> => {
      const { done, value } = (await reader?.read()) ?? { done: true };
      size += value?.length ?? 0;
      text += decoder.decode(value, { stream: !done });
      return done || size > maximumBody || (await isDone());
    };
    await isDone();
    return isLate || size > maximumBody ? null : text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    stop();
  }
};
const quietly = (work: () => void) => {
  try {
    work();
  } catch {
    // Observation must not break the request of the page.
  }
};

const observeFetch = (notify: Listener) =>
  wrapMethod(globalThis, "fetch", (original) => async (input, init) => {
    const finish = startTimer();
    const report = (response?: Response) =>
      quietly(() => {
        const isRequest = input instanceof Request;
        notify({
          body: init?.body,
          headers: init && headersOf(init.headers),
          method: init?.method || (isRequest ? input.method : "GET"),
          readResponse: () =>
            response ? readSoon(response) : Promise.resolve(null),
          responseHeaders: response && Object.fromEntries(response.headers),
          responseSize: sizeOf(response?.headers.get("content-length")),
          status: response?.status ?? 0,
          type: "fetch",
          url: isRequest ? input.url : String(input),
          ...finish(),
        });
      });
    try {
      const response = await original.call(globalThis, input, init);
      report(response);
      return response;
    } catch (error) {
      report();
      throw error;
    }
  });

interface Opened {
  finish: ReturnType<typeof startTimer>;
  headers: Headers;
  method: string;
  url: string;
}
const parseHeaders = (text: string): Headers =>
  Object.fromEntries(
    text
      .split("\r\n")
      .map((line) => line.split(": "))
      .flatMap(([name, value]) => (name && value ? [[name, value]] : []))
  );
const readXhr = (request: XMLHttpRequest) => {
  try {
    const text =
      request.responseType === "json"
        ? JSON.stringify(request.response)
        : request.responseText;
    return text.length > maximumBody ? null : text;
  } catch {
    return null;
  }
};

const observeXhr = (notify: Listener) => {
  const opened = new WeakMap<XMLHttpRequest, Opened>();
  const { prototype } = XMLHttpRequest;
  const restore = [
    wrapMethod(
      prototype,
      "open",
      (original) =>
        function open(
          this: XMLHttpRequest,
          method: string,
          url: string | URL,
          ...rest: [boolean?, (string | null)?, (string | null)?]
        ) {
          opened.set(this, {
            finish: startTimer(),
            headers: {},
            method,
            url: String(url),
          });
          const [isAsync = true, user, secret] = rest;
          original.call(this, method, url, isAsync, user, secret);
        }
    ),
    wrapMethod(
      prototype,
      "setRequestHeader",
      (original) =>
        function setRequestHeader(
          this: XMLHttpRequest,
          name: string,
          value: string
        ) {
          const known = opened.get(this);
          if (known) {
            known.headers[name] = value;
          }
          original.call(this, name, value);
        }
    ),
    wrapMethod(
      prototype,
      "send",
      (original) =>
        function send(
          this: XMLHttpRequest,
          body?: Document | XMLHttpRequestBodyInit | null
        ) {
          const known = opened.get(this);
          if (known) {
            const report = () =>
              quietly(() =>
                notify({
                  body: body instanceof Document ? null : body,
                  headers: known.headers,
                  method: known.method,
                  readResponse: () => Promise.resolve(readXhr(this)),
                  responseHeaders: parseHeaders(this.getAllResponseHeaders()),
                  responseSize: sizeOf(
                    this.getResponseHeader("content-length")
                  ),
                  status: this.status,
                  type: "xhr",
                  url: known.url,
                  ...known.finish(),
                })
              );
            this.addEventListener("loadend", report);
          }
          original.call(this, body);
        }
    ),
  ];
  return () => {
    for (const undo of restore) {
      undo();
    }
  };
};

/** Report requests through fetch and XMLHttpRequest until the signal aborts. */
export const observeRequests = (signal: AbortSignal, notify: Listener) => {
  const listener: Listener = (request) => {
    if (!signal.aborted) {
      notify(request);
    }
  };
  const restore = [observeFetch(listener), observeXhr(listener)];
  signal.addEventListener(
    "abort",
    () => {
      for (const undo of restore) {
        undo();
      }
    },
    { once: true }
  );
};
