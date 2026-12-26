import { later } from "@ownside/core/client";

import {
  inspect,
  isItems,
  isMethod,
  isString,
  itemsOf,
  member,
  tagOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type {
  NetworkOptions,
  NetworkRequest,
  NetworkResponse,
} from "./options.js";
import { createRequestTiming } from "./request-timing.js";
import type { Sink } from "./sink.js";

/** Longer texts are cut when they are recorded. */
export const longestBody = 4_194_304;
const enormousBody = 104_857_600;
const keptCharacters = 1000;
const sanitizerTimeout = 10_000;

type Headers = Readonly<Record<string, Item>>;
export interface CapturedRequest {
  body?: Item;
  credentials?: string | undefined;
  headers: Headers;
  initiatorType: "FETCH" | "IONIC" | "XHR";
  method: string;
  mode?: string | undefined;
  referrer?: string | undefined;
  url: string;
}
export interface CapturedResponse {
  body?: Item;
  headers: Headers;
  method?: string | undefined;
  responseType?: string | undefined;
  status: number;
  url?: string | undefined;
}

const toTexts = (headers: Item) =>
  Object.fromEntries(
    Object.entries(itemsOf(headers)).map(([name, value]) => [
      name,
      String(value),
    ])
  );
const isThenable = (value: Item) => isMethod(member(value, "then"));
const absolute = (url: string, base: string) =>
  URL.canParse(url, base) ? new URL(url, base).href : url;

/** Call a sanitizer. Its failure counts as a null result. */
const sanitize = <Subject>(
  sanitizer: ((subject: Subject) => Item) | undefined,
  subject: Subject
): Item => {
  if (!sanitizer) {
    return inspect(subject);
  }
  try {
    return sanitizer(subject);
  } catch (error) {
    console.error(error);
    return null;
  }
};

/** Pass requests and responses through the sanitizers of the page, and record them. */
export const createNetwork = (
  add: Sink["add"],
  options: NetworkOptions & { recordBodies: boolean },
  isRecording: () => boolean,
  signal: AbortSignal
) => {
  const timing = createRequestTiming(signal);
  const ignored = new Set<string>();
  // Requests whose sanitizer has not answered. Their responses wait for it.
  const waiting = new Map<string, Promise<void>>();

  const limitBody = (body: Item) => {
    if (!options.recordBodies) {
      return;
    }
    const text = tagOf(body) === "Object" ? JSON.stringify(body) : body;
    if (!isString(text)) {
      return body;
    }
    if (text.length > enormousBody) {
      add("DebugLog", () => ({
        message: `Dropped enormous network body of size ${text.length}`,
      }));
    }
    return text.length > longestBody
      ? `${text.slice(0, keptCharacters)} ... LogRocket is truncating to first 1000 characters. Consider sanitizing large network bodies: https://docs.logrocket.com/reference/network`
      : body;
  };
  const withTimeout = async (answer: Promise<Item>) => {
    const limit = Promise.withResolvers<never>();
    const cancel = later(signal, sanitizerTimeout, () =>
      limit.reject(
        new Error("LogRocket network sanitizer timed out after 10 seconds.")
      )
    );
    try {
      return await Promise.race([answer, limit.promise]);
    } finally {
      cancel();
    }
  };
  const describeRequest = (
    id: string,
    { initiatorType, method }: CapturedRequest,
    sanitized: Item,
    base: string
  ): Items | null => {
    if (!isItems(sanitized)) {
      ignored.add(id);
      return null;
    }
    const { body, credentials, headers, mode, referrer, url } = sanitized;
    return {
      body: limitBody(body),
      credentials: credentials || undefined,
      headers: toTexts(headers),
      initiatorType,
      method,
      mode: mode || undefined,
      referrer: referrer || undefined,
      reqId: id,
      url: absolute(String(url), base),
    };
  };
  const describeResponse = (
    id: string,
    { method, responseType, status }: CapturedResponse,
    sanitized: Item,
    resourceTiming: Items | undefined
  ): Items => ({
    method,
    reqId: id,
    responseType,
    ...(isItems(sanitized)
      ? {
          body: limitBody(sanitized.body),
          headers: toTexts(sanitized.headers),
          status: sanitized.status,
        }
      : { body: null, headers: {}, status }),
    ...(resourceTiming && { resourceTiming }),
  });
  const settle = async (answer: Item) => {
    try {
      // SAFETY: The caller has checked that the value has a then() method.
      return await withTimeout(Promise.resolve(answer as Item));
    } catch (error) {
      console.error(error);
      return null;
    }
  };
  const { requestSanitizer, responseSanitizer } = options;

  const addResponse = async (
    id: string,
    response: CapturedResponse,
    time: number,
    href: string,
    resourceTiming: Items | undefined
  ) => {
    await waiting.get(id);
    if (signal.aborted || ignored.delete(id)) {
      return;
    }
    const result = sanitize(
      // SAFETY: Page code receives and returns plain data in the documented shape.
      responseSanitizer as ((subject: NetworkResponse) => Item) | undefined,
      // SAFETY: Header values are texts, and the method is known for all requests.
      { ...response, reqId: id } as NetworkResponse
    );
    const sanitized = isThenable(result) ? await settle(result) : result;
    if (!signal.aborted) {
      add(
        "network.ResponseEvent",
        () => describeResponse(id, response, sanitized, resourceTiming),
        { href, time }
      );
    }
  };
  return {
    addRequest(id: string, request: CapturedRequest, base = document.baseURI) {
      if (signal.aborted) {
        return;
      }
      const time = Date.now();
      const { href } = location;
      const result = sanitize(
        // SAFETY: Page code receives and returns plain data in the documented shape.
        requestSanitizer as ((subject: NetworkRequest) => Item) | undefined,
        // SAFETY: Header values are texts in this shape.
        { ...request, reqId: id } as NetworkRequest
      );
      const record = (sanitized: Item) => {
        if (!signal.aborted) {
          add(
            "network.RequestEvent",
            () => describeRequest(id, request, sanitized, base),
            { href, time }
          );
        }
      };
      if (!isThenable(result)) {
        record(result);
        return;
      }
      const finish = async () => {
        record(await settle(result));
        waiting.delete(id);
      };
      waiting.set(id, finish());
    },
    addResponse(id: string, response: CapturedResponse) {
      const resourceTiming = timing.end(id);
      if (!signal.aborted) {
        void addResponse(
          id,
          response,
          Date.now(),
          location.href,
          resourceTiming
        );
      }
    },
    isIgnored(id: string) {
      const isSkipped = signal.aborted || !isRecording() || ignored.has(id);
      if (isSkipped) {
        timing.end(id);
      }
      return isSkipped;
    },
    startRequest: timing.start,
    /** Without this, nothing sees the body of a response. */
    wantsResponses: options.recordBodies || responseSanitizer !== undefined,
  };
};
export type Network = ReturnType<typeof createNetwork>;
