import { replyText } from "@ownside/core/request";
import { fieldsOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The most that a reply of the chat service or the store may hold, in bytes. */
export const longestReply = 10_000_000;

const retried = new Set([0, 429, 502, 503]);
const retries = 3;

export interface Call {
  url: string;
  method?: "GET" | "POST";
  body?: Fields | FormData;
  headers?: Record<string, string>;
  /** Ask again after temporary failures. Defaults to true. */
  retry?: boolean;
}
export interface Answer {
  authorization: string | null;
  ok: boolean;
  status: number;
  value: Value;
}

const none: Answer = {
  authorization: null,
  ok: false,
  status: 0,
  value: undefined,
};

const pause = (delay: number, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(() => resolve(null), delay);
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      resolve(null);
    },
    { once: true }
  );
  return promise;
};

/** Requests that stop with the chat, and try again after temporary failures. */
export const createHttp = (signal: AbortSignal) => {
  const once = async ({ body, headers, method, url }: Call) => {
    if (signal.aborted) {
      return none;
    }
    const form = body instanceof FormData;
    try {
      const reply = await fetch(url, {
        ...(body && { body: form ? body : JSON.stringify(body) }),
        headers: {
          ...(body && !form && { "Content-Type": "application/json" }),
          ...headers,
        },
        method: method ?? "GET",
        signal,
      });
      const text = await replyText(reply, longestReply, signal);
      if (text === undefined) {
        // The service has the request, so nothing asks again.
        return { ...none, status: reply.status };
      }
      return {
        authorization: reply.headers.get("authorization"),
        ok: reply.ok,
        status: reply.status,
        value: parseValue(text || "null"),
      };
    } catch {
      return none;
    }
  };
  const attempt = async (call: Call, count: number): Promise<Answer> => {
    const answer = await once(call);
    if (
      signal.aborted ||
      call.retry === false ||
      count >= retries ||
      !retried.has(answer.status)
    ) {
      return answer;
    }
    await pause(500 * 2 ** count + Math.random() * 1000, signal);
    return signal.aborted ? none : attempt(call, count + 1);
  };
  return {
    pause: (delay: number) => pause(delay, signal),
    send: (call: Call) => attempt(call, 0),
  };
};
export type Http = ReturnType<typeof createHttp>;

/** The machine-readable reason in a failed answer. */
export const errorCode = (answer: Answer) => {
  const { error, errorCode: code } = fieldsOf(answer.value);
  return textOf(code) ?? textOf(fieldsOf(error).code) ?? textOf(error) ?? "";
};
