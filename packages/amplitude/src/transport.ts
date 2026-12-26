import { replyText } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import {
  fieldsOf,
  isFields,
  numberOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { canCompress, gzipOrText } from "@ownside/replay/compress";

export type TransportType = "beacon" | "fetch" | "xhr";
export interface TransportOptions {
  /** Let a small request outlive the page. Defaults to true. */
  enableKeepalive?: boolean;
  headers?: Record<string, string>;
  referrerPolicy?: ReferrerPolicy;
  type: TransportType;
}
export type Status =
  | "Timeout"
  | "failed"
  | "invalid"
  | "payload_too_large"
  | "rate_limit"
  | "success"
  | "unknown";
export interface Response {
  /** The reply of the service. Absent when the service did not answer properly. */
  body?: Fields;
  status: Status;
  statusCode: number;
}
export interface Transport {
  send: (
    url: string,
    payload: Fields,
    compress: boolean,
    /** Nothing is sent after it aborts, also when compression was still running. */
    signal: AbortSignal
  ) => Promise<Response | null>;
}
const compressFrom = 2048;
const keepaliveLimit = 16_384;
const baseHeaders = { Accept: "*/*", "Content-Type": "application/json" };

const statusOf = (code: number): Status => {
  if (code >= 200 && code < 300) {
    return "success";
  }
  const known = new Map<number, Status>([
    [408, "Timeout"],
    [413, "payload_too_large"],
    [429, "rate_limit"],
  ]).get(code);
  if (known) {
    return known;
  }
  if (code >= 500) {
    return "failed";
  }
  return code >= 400 ? "invalid" : "unknown";
};
/** What each kind of reply says, with the values for members that the service left out, in the order that logs show. */
const replies = new Map<Status, [string, Value][]>([
  [
    "invalid",
    [
      ["error", ""],
      ["missingField", ""],
      ["eventsWithInvalidFields", {}],
      ["eventsWithMissingFields", {}],
      ["eventsWithInvalidIdLengths", {}],
      ["epsThreshold", 0],
      ["exceededDailyQuotaDevices", {}],
      ["silencedDevices", []],
      ["silencedEvents", []],
      ["throttledDevices", {}],
      ["throttledEvents", []],
    ],
  ],
  ["payload_too_large", [["error", ""]]],
  [
    "rate_limit",
    [
      ["error", ""],
      ["epsThreshold", 0],
      ["throttledDevices", {}],
      ["throttledUsers", {}],
      ["exceededDailyQuotaDevices", {}],
      ["exceededDailyQuotaUsers", {}],
      ["throttledEvents", []],
    ],
  ],
  [
    "success",
    [
      ["eventsIngested", 0],
      ["payloadSizeBytes", 0],
      ["serverUploadTime", 0],
    ],
  ],
]);
const wireName = (name: string) =>
  name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);
const describe = (reply: Fields): Response => {
  const statusCode = numberOf(reply.code) ?? 0;
  const status = statusOf(statusCode);
  const members = replies.get(status);
  return members
    ? {
        body: Object.fromEntries(
          members.map(([name, absent]) => [
            name,
            reply[wireName(name)] ?? absent,
          ])
        ),
        status,
        statusCode,
      }
    : { status, statusCode };
};
const longestReply = 1024 * 1024;
// The service repeats the status in its JSON. Other servers only send a status.
const readReply = (text: string, status: number) => {
  const body = parseFields(text);
  return describe(isFields(body) ? body : { code: status });
};

const encode = async (payload: Fields, compress: boolean) => {
  const text = JSON.stringify(payload);
  if (!compress || text.length < compressFrom || !canCompress()) {
    return { body: text, headers: baseHeaders };
  }
  const { body, encoding } = await gzipOrText(text);
  return {
    body,
    headers: encoding
      ? { ...baseHeaders, "Content-Encoding": encoding }
      : baseHeaders,
  };
};

const fetchTransport = ({
  enableKeepalive = true,
  headers = {},
  referrerPolicy,
}: Partial<TransportOptions>): Transport => ({
  async send(url, payload, compress, signal) {
    const encoded = await encode(payload, compress);
    if (signal.aborted) {
      return null;
    }
    const { body } = encoded;
    const response = await fetch(url, {
      body,
      headers: { ...headers, ...encoded.headers },
      keepalive: enableKeepalive && body.length <= keepaliveLimit,
      method: "POST",
      ...(referrerPolicy && { referrerPolicy }),
    });
    const text = await replyText(response, longestReply, signal);
    return signal.aborted ? null : readReply(text ?? "", response.status);
  },
});

const xhrTransport = ({
  headers = {},
}: Partial<TransportOptions>): Transport => ({
  async send(url, payload, compress, signal) {
    const request = new XMLHttpRequest();
    const { promise, resolve } = Promise.withResolvers<Response>();
    request.open("POST", url, true);
    request.addEventListener("loadend", () =>
      resolve(readReply(request.responseText, request.status))
    );
    const encoded = await encode(payload, compress);
    if (signal.aborted) {
      return null;
    }
    for (const [name, value] of Object.entries({
      ...headers,
      ...encoded.headers,
    })) {
      request.setRequestHeader(name, value);
    }
    request.send(encoded.body);
    return await promise;
  },
});

const beaconTransport = (): Transport => ({
  send(url, payload) {
    const text = JSON.stringify(payload);
    const { events } = fieldsOf(payload);
    return Promise.resolve(
      describe(
        tryBeacon(url, text)
          ? {
              code: 200,
              events_ingested: Array.isArray(events) ? events.length : 0,
              payload_size_bytes: text.length,
              server_upload_time: Date.now(),
            }
          : { code: 500 }
      )
    );
  },
});

export const createTransport = (
  choice: TransportOptions | TransportType = "fetch"
): Transport => {
  const options: Partial<TransportOptions> =
    choice === "beacon" || choice === "fetch" || choice === "xhr"
      ? { type: choice }
      : choice;
  switch (options.type) {
    case "xhr": {
      return xhrTransport(options);
    }
    case "beacon": {
      return beaconTransport();
    }
    default: {
      return fetchTransport(options);
    }
  }
};
