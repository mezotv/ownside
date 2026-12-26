import { later } from "@ownside/core/client";

import type { Body } from "./request-body.js";
import { isReadable } from "./request-body.js";

export const requestStates = {
  aborted: 2,
  failed: 4,
  hidden: 3,
  received: 1,
} as const;

export type HeaderPairs = [name: string, value: string][];

export interface Reply {
  body: Body;
  headers: HeaderPairs;
  state: number;
  status: number;
}

const longestRead = 2000;

/** Read a copy of a body that the page streams, but not for long and not all of it. */
export const readStream = async (
  stream: ReadableStream<Uint8Array>,
  maximum: number,
  signal: AbortSignal
) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let isLate = false;
  const cancelTimer = later(signal, longestRead, () => {
    isLate = true;
    void reader.cancel();
  });
  let text = "";
  let size = 0;
  try {
    while (size <= maximum) {
      // oxlint-disable-next-line no-await-in-loop -- A stream gives its parts in order.
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value.slice(0, maximum - size), { stream: true });
      size += value.length;
    }
  } catch {
    text = "";
  }
  cancelTimer();
  if (size > maximum) {
    void reader.cancel();
  }
  return isLate ? "" : text;
};

const isAbort = (error: Error | undefined) => error?.name === "AbortError";

export const fetchReply = async (result: Promise<Response>): Promise<Reply> => {
  try {
    const reply = await result;
    const isHidden = reply.type === "opaque" || reply.type === "opaqueredirect";
    let state: number = reply.ok
      ? requestStates.received
      : requestStates.failed;
    if (isHidden) {
      state = requestStates.hidden;
    }
    let body: string | null = null;
    if (isReadable(reply.headers.get("content-type"))) {
      try {
        body = await reply.clone().text();
      } catch {
        state = requestStates.aborted;
      }
    }
    return { body, headers: [...reply.headers], state, status: reply.status };
  } catch (error) {
    // SAFETY: Fetch rejects with an error or with the reason of the page, which is only checked.
    const state = isAbort(error as Error | undefined)
      ? requestStates.aborted
      : requestStates.failed;
    return { body: undefined, headers: [], state, status: 0 };
  }
};

const parseHeaders = (text: string | null) =>
  [
    ...(text ?? "").matchAll(/(?<name>[^:\r\n]*):\s+(?<value>.*)(?:\r\n|$)/gu),
  ].map(({ groups }): [string, string] => [
    groups?.name ?? "",
    groups?.value ?? "",
  ]);

/** Wait until a request ends, however it ends. */
export const requestReply = async (request: XMLHttpRequest): Promise<Reply> => {
  const { promise, resolve } = Promise.withResolvers<number>();
  const { aborted, failed, received } = requestStates;
  request.addEventListener("load", () => resolve(received));
  request.addEventListener("abort", () => resolve(aborted));
  request.addEventListener("readystatechange", () => {
    if (request.readyState === 4 && request.status !== 0) {
      resolve(request.status < 400 ? received : failed);
    }
  });
  request.addEventListener("error", () =>
    resolve(request.readyState === 0 ? aborted : failed)
  );
  const state = await promise;
  return {
    body:
      request.responseType === "text" ? request.responseText : request.response,
    headers: parseHeaders(request.getAllResponseHeaders()),
    state,
    status: request.status,
  };
};
