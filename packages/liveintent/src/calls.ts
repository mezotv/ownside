import { parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { liveConnectError } from "./failures.js";

const defaultTimeout = 5000;

export interface CallOptions<Result> {
  agent?: string | undefined;
  /** Validate the parsed response. Undefined means that it is malformed. */
  parse: (value: Value) => Result | undefined;
  /** Used when the response has no body. */
  empty?: Result;
  timeout?: number | undefined;
}
export interface Answer<Result> {
  data: Result;
  expires: Date | undefined;
}

const syntaxError = (text: string) => {
  try {
    JSON.parse(text);
  } catch (error) {
    return error instanceof Error ? error : undefined;
  }
};
const readBody = <Result>(
  text: string,
  { empty, parse }: CallOptions<Result>
) => {
  if (text === "" && empty !== undefined) {
    return empty;
  }
  const invalid = syntaxError(text);
  if (invalid) {
    throw liveConnectError(
      "JsonParsingError",
      "Failed parsing response to json",
      invalid
    );
  }
  const value = parseValue(text);
  const result = parse(value);
  if (result === undefined) {
    throw liveConnectError(
      "ResponseParsingError",
      `Failed parsing response: Failed parsing response: ${JSON.stringify(value)}`
    );
  }
  return result;
};

/** Request JSON with cookies. LiveIntent's servers expect XMLHttpRequest defaults. */
export const getJson = async <Result>(
  signal: AbortSignal,
  url: string,
  options: CallOptions<Result>
): Promise<Answer<Result>> => {
  signal.throwIfAborted();
  const { promise, resolve } = Promise.withResolvers<null>();
  const xhr = new XMLHttpRequest();
  const cancel = () => xhr.abort();
  xhr.open("GET", url);
  xhr.timeout = options.timeout || defaultTimeout;
  xhr.withCredentials = true;
  if (options.agent) {
    xhr.setRequestHeader("X-LI-Provided-User-Agent", options.agent);
  }
  xhr.addEventListener("loadend", () => {
    signal.removeEventListener("abort", cancel);
    resolve(null);
  });
  signal.addEventListener("abort", cancel, { once: true });
  xhr.send();
  await promise;
  signal.throwIfAborted();
  if ((xhr.status < 200 || xhr.status >= 300) && xhr.status !== 304) {
    throw liveConnectError(
      "RequestError",
      `Failed sending request to url ${url}`,
      liveConnectError(
        "XhrRequestError",
        `Error during XHR call: ${xhr.status}, url: ${url}`
      )
    );
  }
  const expires = new Date(xhr.getResponseHeader("expires") ?? "");
  return {
    data: readBody(xhr.responseText, options),
    expires: Number.isNaN(expires.getTime()) ? undefined : expires,
  };
};

/** Request an image. The promise rejects when it does not load. */
export const loadImage = (signal: AbortSignal, url: string) => {
  const { promise, reject, resolve } = Promise.withResolvers<null>();
  if (signal.aborted) {
    reject(signal.reason);
    return promise;
  }
  const settled = new AbortController();
  const image = new Image();
  image.addEventListener("load", () => {
    settled.abort();
    resolve(null);
  });
  image.addEventListener("error", () => {
    settled.abort();
    reject(liveConnectError("PixelError", `Failed loading pixel: ${url}`));
  });
  signal.addEventListener("abort", () => reject(signal.reason), {
    once: true,
    signal: settled.signal,
  });
  image.src = url;
  return promise;
};
