import { isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Exchange, RealtimeMessage, Session } from "./session.js";

const limit = 1000;
const httpVersion = "HTTP/1.1";
const mark = "redacted";
/** Parameters and details that prove who the visitor is. */
const secrets = new Set([
  "anonymous_session",
  "auth_tokens",
  "intercom_user_jwt",
  "salesforce_identity_token",
  "shopify_cart_token",
  "user_hash",
]);
const secretValues =
  /"(?<name>anonymous_session|aws_access_key|help_center_session|policy|salesforce_identity_token|signature|token|ws_url)":\s*"(?:[^"\\]|\\.)*"/gu;

/** Take the proofs of identity out of the details of a person. */
const withoutSecrets = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      if (secrets.has(name)) {
        return [name, mark];
      }
      // A person can have attributes of their own.
      return [name, isFields(value) ? withoutSecrets(value) : value];
    })
  );
const safeBody = (body: string) =>
  body
    .split("&")
    .map((pair) => {
      const [name = "", value = ""] = pair.split("=");
      if (secrets.has(name)) {
        return `${name}=${mark}`;
      }
      if (name !== "user_data") {
        return pair;
      }
      const details = parseFields(decodeURIComponent(value));
      return `${name}=${details ? encodeURIComponent(JSON.stringify(withoutSecrets(details))) : mark}`;
    })
    .join("&");
/** The answer for a sheet is what the visitor's details are signed with. */
const safeAnswer = (url: string, text: string) =>
  url.endsWith("/sheets/open")
    ? JSON.stringify(mark)
    : text.replaceAll(secretValues, `"$<name>":"${mark}"`);
const keep = (list: Fields[], item: Fields) => {
  list.push(item);
  if (list.length > limit) {
    list.shift();
  }
};
const typeOf = (headers: readonly Fields[]) =>
  textOf(
    headers.find(({ name }) => textOf(name)?.toLowerCase() === "content-type")
      ?.value
  );
const headersOf = (entries: Iterable<[string, string]>) =>
  Array.from(entries, ([name, value]) => ({ name, value }));

/** One request in the HTTP Archive format. */
const entryOf = (exchange: Exchange): Fields => {
  const { started, status, url } = exchange;
  const body = safeBody(exchange.body);
  const text = safeAnswer(url, exchange.text);
  const sent = headersOf(Object.entries(exchange.headers));
  const received = headersOf(exchange.received);
  // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
  return {
    startedDateTime: new Date(started).toISOString(),
    time: Date.now() - started,
    // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
    request: {
      method: "POST",
      url,
      httpVersion,
      headers: sent,
      postData: { mimeType: typeOf(sent) ?? "text/plain", text: body },
    },
    // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
    response: {
      status,
      statusText: "",
      httpVersion,
      headers: received,
      content: { mimeType: typeOf(received) ?? "", size: text.length, text },
    },
  };
};
/** All realtime messages as one connection. */
const connectionOf = (messages: readonly Fields[]): Fields => {
  const first = Number(messages[0]?.time ?? 0);
  // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
  return {
    startedDateTime: new Date(first).toISOString(),
    time: Number(messages.at(-1)?.time ?? first) - first,
    // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
    request: {
      method: "GET",
      url: "realtime://messenger",
      httpVersion,
      headers: [],
    },
    // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
    response: {
      status: 101,
      statusText: "Switching Protocols",
      httpVersion,
      headers: [],
      content: { mimeType: "", size: 0, text: "" },
    },
    comment: "Realtime messages from the Ably and Nexus clients",
    _resourceType: "websocket",
    _webSocketMessages: [...messages],
  };
};

/** Keep the newest requests, realtime messages and page errors. */
export const createCapture = (session: Session, signal: AbortSignal) => {
  const requests: Fields[] = [];
  const messages: Fields[] = [];
  const errors: Fields[] = [];
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);

  session.watch({
    exchange: (exchange) => keep(requests, entryOf(exchange)),
    message: ({ direction, name, source, value }: RealtimeMessage) =>
      // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
      keep(messages, {
        type: direction,
        time: Date.now(),
        opcode: 1,
        // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
        data: JSON.stringify({ source, name, data: value }),
      }),
  });
  window.addEventListener(
    "error",
    ({ error, message }) => {
      keep(errors, {
        at: Date.now(),
        level: "uncaught-error",
        message,
        stack: error instanceof Error ? error.stack : undefined,
      });
    },
    { signal: active }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) => {
      const failure: Value | Error = reason;
      keep(errors, {
        at: Date.now(),
        level: "unhandled-rejection",
        message: failure instanceof Error ? failure.message : String(failure),
        stack: failure instanceof Error ? failure.stack : undefined,
      });
    },
    { signal: active }
  );
  active.addEventListener("abort", () => session.watch(), { once: true });

  return {
    stop: () => lifetime.abort(),
    /** Everything so far, in the form that the recording page reads. */
    take(): Fields {
      lifetime.abort();
      // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
      return {
        har: {
          // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
          log: {
            version: "1.2",
            creator: { name: "intercom-session-recorder", version: "1" },
            entries: [
              ...requests,
              ...(messages.length ? [connectionOf(messages)] : []),
            ],
          },
        },
        consoleLog: errors,
        reduxLog: [],
      };
    },
  };
};

export type Capture = ReturnType<typeof createCapture>;
