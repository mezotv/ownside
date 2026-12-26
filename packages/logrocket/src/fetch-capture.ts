import { wrapMethod } from "@ownside/replay/patch";

import { inspect, member } from "./items.js";
import type { Item } from "./items.js";
import { longestBody } from "./network.js";
import type { CapturedResponse, Network } from "./network.js";

const binaryNotice = "LogRocket skipped consuming a binary body.";
const streamNotice = "LogRocket skipped consuming an event-stream body.";
const describeProblem = (error: Item) => String(member(error, "message"));

const readHeaders = (headers: HeadersInit | undefined) => {
  if (!headers) {
    return {};
  }
  // Lists of pairs are read by their position, as the original does.
  if (Array.isArray(headers)) {
    return Object.fromEntries(
      headers.map((pair, index) => [String(index), String(pair)])
    );
  }
  return headers instanceof Headers
    ? Object.fromEntries(headers)
    : { ...headers };
};
const describe = (source: Request | RequestInit) => ({
  credentials: source.credentials || undefined,
  headers: readHeaders(source.headers),
  initiatorType: "FETCH" as const,
  method: source.method?.toUpperCase() ?? "GET",
  mode: source.mode || undefined,
  referrer: source.referrer || undefined,
});
const isBinary = (type: string) =>
  (type.startsWith("image/") && type !== "image/svg+xml") ||
  type.startsWith("video/") ||
  type === "application/octet-stream";
/**
 * An empty body ends sooner through its stream, as in the original. Reading stops
 * once the text is too long to be recorded.
 */
const readText = async (copy: Response, signal: AbortSignal) => {
  if (!copy.body) {
    return await copy.text();
  }
  const reader = copy.body.getReader();
  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      // The stream has failed already.
    }
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let text = "";
  try {
    let part = await reader.read();
    while (!part.done && text.length <= longestBody) {
      text += decoder.decode(part.value, { stream: true });
      // oxlint-disable-next-line no-await-in-loop -- the parts of a stream come in order
      part = await reader.read();
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    void cancel();
  }
  return text;
};
const readBody = async (copy: Response, signal: AbortSignal) => {
  try {
    return await readText(copy, signal);
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError"
      ? undefined
      : `LogRocket error reading body: ${describeProblem(inspect(error))}`;
  }
};
const readResponse = async (response: Response, signal: AbortSignal) => {
  const type = response.headers.get("content-type") ?? "";
  if (type === "text/event-stream") {
    return streamNotice;
  }
  if (isBinary(type)) {
    return binaryNotice;
  }
  let copy: Response;
  try {
    copy = response.clone();
  } catch (error) {
    return `LogRocket fetch error: ${describeProblem(inspect(error))}`;
  }
  return await readBody(copy, signal);
};
const readRequest = async (copy: Request | string) => {
  if (!(copy instanceof Request)) {
    return copy;
  }
  try {
    return await copy.text();
  } catch (error) {
    return `LogRocket fetch error: ${describeProblem(inspect(error))}`;
  }
};
const copyRequest = (request: Request) => {
  try {
    return request.clone();
  } catch (error) {
    return `LogRocket fetch error: ${describeProblem(inspect(error))}`;
  }
};

/** Record requests that the page makes with fetch(), without delaying them. */
export const observeFetch = (
  network: Network,
  isOwn: (url: string) => boolean,
  /** Runs around the native call, because some polyfills use XMLHttpRequest. */
  nestedCall: <Result>(work: () => Result) => Result,
  signal: AbortSignal
) => {
  let count = 0;
  const isPolyfill = Boolean(member(inspect(window.fetch), "polyfill"));
  const track = async (
    id: string,
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    copy: Request | string | undefined,
    answer: Promise<Response>
  ) => {
    const isRequest = input instanceof Request;
    const details = describe(isRequest ? input : (init ?? {}));
    const { method } = details;
    const announce = async () => {
      // The original reports a request after the code that starts it has finished.
      await Promise.resolve();
      const body =
        copy === undefined ? inspect(init?.body) : await readRequest(copy);
      network.addRequest(id, {
        ...details,
        body,
        url: isRequest ? input.url : String(input),
      });
    };
    const announced = announce();
    let result: CapturedResponse;
    try {
      const response = await answer;
      await announced;
      if (network.isIgnored(id)) {
        return;
      }
      result = {
        body: network.wantsResponses
          ? await readResponse(response, signal)
          : undefined,
        headers: Object.fromEntries(response.headers),
        method,
        responseType: response.type.toUpperCase(),
        status: response.status,
        url: response.url,
      };
    } catch (error) {
      await announced;
      result = {
        body: String(error),
        headers: {},
        status: 0,
      };
    }
    network.addResponse(id, result);
  };
  const restore = wrapMethod(
    window,
    "fetch",
    (original) =>
      function fetch(input, init) {
        const url = input instanceof Request ? input.url : String(input);
        const call = () => nestedCall(() => original.call(window, input, init));
        if (signal.aborted || isOwn(url)) {
          return call();
        }
        const id = `fetch-${count}`;
        count += 1;
        const copy = input instanceof Request ? copyRequest(input) : undefined;
        network.startRequest(id, {
          base: document.baseURI,
          initiator: isPolyfill ? "XHR" : "FETCH",
          url,
        });
        const answer = call();
        void track(id, input, init, copy, answer);
        return answer;
      }
  );
  signal.addEventListener("abort", restore, { once: true });
};
