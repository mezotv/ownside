import { quietly } from "@ownside/core/async";
import { privateBeacon } from "@ownside/core/transport";
import { canCompress, gzip, toBase64 } from "@ownside/replay/compress";

import { gzipSync } from "./gzip.js";
import type { Config, RequestReply, Transport } from "./options.js";
import { asOwnRequest } from "./own-requests.js";
import { withoutQuery, withQuery } from "./queries.js";
import { listOf, parseJson, recordOf, stringify, textOf } from "./values.js";
import type { Properties } from "./values.js";

export type Compression = "base64" | "gzip-js";

export interface PageRequest {
  url: string;
  method?: "GET" | "POST";
  data?: Properties | Properties[];
  /** "best" selects what the project supports. */
  compression?: Compression | "best" | undefined;
  /** Used with "best" when the project supports no compression. */
  fallback?: Compression;
  /** Compress before returning, so that the request starts in this task. */
  instant?: boolean;
  /** Where to put the sending time. "batch" also wraps the events. */
  stamp?: "batch" | "body" | "query";
  /** Requests with one key share a queue entry and a quota. */
  batchKey?: string | undefined;
  batchGroup?: string;
  transport?: Transport | undefined;
  timeout?: number;
  headers?: Record<string, string>;
  attempts?: number;
  /** Also call back when the request never leaves the page. */
  callbackOnDrop?: boolean;
  callback?: ((reply: RequestReply, retryAfter?: number) => void) | undefined;
  onStart?: (url: string) => void;
}

interface Encoded {
  body: string | Uint8Array<ArrayBuffer> | null;
  size: number;
  type: string | undefined;
  url: string;
}

const plain = "text/plain";
const defaultTimeout = 60_000;
/** Browsers cancel keepalive requests above 64 KiB in total. */
const keepaliveLimit = 52_428.8;
const splitLimit = 16_384;
let keptAlive = 0;

const sizeOf = (text: string) => new Blob([text]).size;
const encodeText = (text: string) => toBase64(new TextEncoder().encode(text));

const isoTime = (event: Properties): Properties => {
  const { timestamp } = event;
  return timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
    ? { ...event, timestamp: timestamp.toISOString() }
    : event;
};
const stampData = ({
  data,
  method,
  stamp,
}: PageRequest): PageRequest["data"] => {
  if (method !== "POST" || !data) {
    return data;
  }
  const sentAt = new Date().toISOString();
  if (stamp === "body") {
    return Array.isArray(data)
      ? data.map((item) => ({ ...item, sent_at: sentAt }))
      : { ...data, sent_at: sentAt };
  }
  if (stamp !== "batch") {
    return data;
  }
  const batch = (Array.isArray(data) ? data : [data]).map(isoTime);
  return {
    api_key: recordOf(batch[0]?.properties).token,
    batch,
    sent_at: sentAt,
  };
};
const stampUrl = ({ method, stamp, url }: PageRequest) =>
  stamp === "query"
    ? withQuery(url, { [method === "POST" ? "sent_at" : "_"]: Date.now() })
    : url;

const encodeSync = (
  request: PageRequest,
  compression: Compression | undefined
): Encoded => {
  const { data, transport, url } = request;
  if (!data) {
    return {
      body: null,
      size: 0,
      type: undefined,
      url: compression === "base64" ? withQuery(url, { compression }) : url,
    };
  }
  const text = stringify(data);
  if (compression === "gzip-js") {
    const body = gzipSync(text);
    return {
      body,
      size: body.length,
      type: plain,
      url: withoutQuery(url, "compression"),
    };
  }
  if (compression === "base64") {
    const encoded = encodeText(text);
    const beacon = transport === "sendBeacon";
    const body = beacon ? encoded : `data=${encodeURIComponent(encoded)}`;
    return {
      body,
      size: sizeOf(body),
      type: beacon ? plain : "application/x-www-form-urlencoded",
      url: withQuery(url, { compression }),
    };
  }
  return { body: text, size: sizeOf(text), type: "application/json", url };
};

/** Read Retry-After as seconds or a date. Waits above 30 seconds are shortened. */
export const retryDelay = (header: string | null, now = Date.now()) => {
  const value = header?.split(",")[0]?.trim() ?? "";
  if (/^\d+$/u.test(value)) {
    return Math.min(Number(value) * 1000, 30_000) || undefined;
  }
  const wait = Date.parse(header ?? "") - now;
  return wait > 0 ? Math.min(wait, 30_000) : undefined;
};

const referrerPolicy = (): Partial<RequestInit> =>
  location.origin === "null" || location.origin !== window.origin
    ? { referrerPolicy: "strict-origin" }
    : { referrer: `${location.origin}/` };

const replyOf = (statusCode: number, text: string): RequestReply => ({
  json: statusCode === 200 ? parseJson(text) : undefined,
  statusCode,
  text,
});

const timedOut = (timeout: number) =>
  new DOMException(
    `PostHog request timed out after ${timeout}ms`,
    "AbortError"
  );

export interface Channel {
  config: () => Config;
  /** The compression that the project's settings select. */
  compression: () => Compression | undefined;
  /** False while the visitor's choice forbids every request. */
  permitted: () => boolean;
  isLimited: (batchKey: string | undefined) => boolean;
  onReply: (reply: RequestReply) => void;
}

/** Send requests through fetch, XMLHttpRequest or a beacon. */
export const createSender = (channel: Channel) => {
  let controller = new AbortController();
  let left = false;

  const viaFetch = async (
    request: PageRequest,
    { body, size, type, url }: Encoded,
    keepalive: boolean
  ) => {
    const { headers, method = "GET", timeout = defaultTimeout } = request;
    const { signal } = controller;
    const expired = new AbortController();
    const timer = setTimeout(() => expired.abort(timedOut(timeout)), timeout);
    const keep =
      keepalive && method === "POST" && keptAlive + size < keepaliveLimit;
    const reserved = keep ? size : 0;
    keptAlive += reserved;
    try {
      const { fetch_options: options } = channel.config();
      const sent = new Headers(headers);
      if (type) {
        sent.append("Content-Type", type);
      }
      request.onStart?.(url);
      const init: RequestInit = {
        body,
        headers: sent,
        keepalive: keep,
        method,
        signal: AbortSignal.any([signal, expired.signal]),
        ...referrerPolicy(),
        ...(options?.cache && { cache: options.cache }),
      };
      const response = await asOwnRequest(() => fetch(url, init));
      const text = await response.text();
      return {
        reply: replyOf(response.status, text),
        wait: retryDelay(response.headers.get("Retry-After")),
      };
    } finally {
      keptAlive -= reserved;
      clearTimeout(timer);
    }
  };

  const viaXhr = (request: PageRequest, { body, type, url }: Encoded) => {
    const { headers, method = "GET", timeout = defaultTimeout } = request;
    const { signal } = controller;
    const { promise, reject, resolve } = Promise.withResolvers<{
      reply: RequestReply;
      wait: number | undefined;
    }>();
    const xhr = new XMLHttpRequest();
    const cancel = () => {
      reject(signal.reason);
      xhr.abort();
    };
    asOwnRequest(() => xhr.open(method, url));
    xhr.timeout = timeout;
    for (const [name, value] of Object.entries(headers ?? {})) {
      xhr.setRequestHeader(name, value);
    }
    if (type) {
      xhr.setRequestHeader("Content-Type", type);
    }
    xhr.addEventListener("timeout", () => reject(timedOut(timeout)));
    xhr.addEventListener("loadend", () => {
      signal.removeEventListener("abort", cancel);
      resolve({
        reply: replyOf(xhr.status, xhr.responseText),
        wait: retryDelay(xhr.getResponseHeader("Retry-After")),
      });
    });
    signal.addEventListener("abort", cancel, { once: true });
    request.onStart?.(url);
    xhr.send(body);
    return promise;
  };

  const deliver = async (
    request: PageRequest,
    encoded: Encoded,
    keepalive = true
  ) => {
    const { signal } = controller;
    try {
      const { reply, wait } = await (request.transport === "XHR"
        ? viaXhr(request, encoded)
        : viaFetch(request, encoded, keepalive));
      if (!signal.aborted && !left) {
        channel.onReply(reply);
        request.callback?.(reply, wait);
      }
    } catch (error) {
      if (!signal.aborted && !left) {
        const reply: RequestReply = {
          error: error instanceof Error ? error : new Error(String(error)),
          statusCode: 0,
        };
        channel.onReply(reply);
        request.callback?.(reply);
      }
    }
  };

  const viaBeacon = (request: PageRequest) => {
    const encoded = encodeSync(
      request,
      request.compression === "gzip-js" ? "gzip-js" : "base64"
    );
    if (!encoded.body) {
      return;
    }
    const body = new Blob([encoded.body], { type: encoded.type ?? plain });
    const { signal } = controller;
    const refused = () => {
      // The browser can refuse later, and the visitor may have answered by then.
      if (signal.aborted || !channel.permitted()) {
        return;
      }
      const { data } = request;
      const batch = Array.isArray(data)
        ? data
        : listOf(data?.batch).map(recordOf);
      if (batch.length > 1 && encoded.size > splitLimit) {
        const middle = Math.ceil(batch.length / 2);
        for (const half of [batch.slice(0, middle), batch.slice(middle)]) {
          viaBeacon({
            ...request,
            data: Array.isArray(data) ? half : { ...data, batch: half },
          });
        }
        return;
      }
      // The browser refused a large body, so keepalive would fail as well.
      quietly(deliver(request, encoded, false));
    };
    if (!asOwnRequest(() => privateBeacon(encoded.url, body, refused))) {
      refused();
    }
  };

  const start = async (request: PageRequest, compression?: Compression) => {
    const { signal } = controller;
    if (
      compression === "gzip-js" &&
      request.data &&
      !request.instant &&
      canCompress()
    ) {
      const body = await quietly(gzip(stringify(request.data)));
      if (signal.aborted) {
        return;
      }
      if (body) {
        const url = withoutQuery(request.url, "compression");
        await deliver(request, { body, size: body.length, type: plain, url });
        return;
      }
    }
    await deliver(request, encodeSync(request, compression));
  };

  return {
    /** Cancel requests that have not finished. Their callbacks do not run. */
    cancel() {
      controller.abort();
      controller = new AbortController();
    },
    /** Let open requests finish, but ignore their replies. */
    leave() {
      left = true;
    },
    send(request: PageRequest) {
      if (!channel.permitted() || channel.isLimited(request.batchKey)) {
        if (request.callbackOnDrop) {
          request.callback?.({ statusCode: channel.permitted() ? 429 : 0 });
        }
        return;
      }
      const config = channel.config();
      const compression =
        request.compression === "best"
          ? (channel.compression() ?? request.fallback)
          : request.compression;
      const wanted = request.transport ?? config.api_transport ?? "fetch";
      const transport =
        wanted === "sendBeacon" && config.disable_beacon ? "fetch" : wanted;
      const { data: _, ...rest } = request;
      const data = stampData(request);
      const prepared: PageRequest = {
        ...rest,
        ...(data && { data }),
        compression,
        headers: { ...config.request_headers, ...request.headers },
        transport,
        url: stampUrl(request),
      };
      if (transport === "sendBeacon") {
        viaBeacon(prepared);
      } else {
        quietly(start(prepared, compression));
      }
    },
  };
};
export type Sender = ReturnType<typeof createSender>;
export const errorName = (reply: RequestReply) => textOf(reply.error?.name);
