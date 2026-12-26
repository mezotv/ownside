import { pause } from "@ownside/core/async";
import { isFields, isPresent, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Reply, Requests, RequestSettings } from "./requests.js";

/** The kinds of event that the pixel accepts, by API path. */
const kinds = new Map([
  ["/", "track"],
  ["/batch", "track"],
  ["/errors", "error"],
  ["/outgoing", "outgoing_link"],
  ["/track", "track"],
  ["/vitals", "web_vitals"],
]);
const loadLimit = 10_000;

const describe = (event: Fields, kind: string, settings: RequestSettings) => {
  const fields: Fields = {};
  for (const [name, value] of Object.entries(event)) {
    if (isPresent(value)) {
      const isNested = isFields(value) || Array.isArray(value);
      fields[name] = isNested ? JSON.stringify(value) : value;
    }
  }
  return new URLSearchParams(
    Object.entries({ type: kind, ...settings.query, ...fields }).map(
      ([name, value]) => [name, String(value)]
    )
  );
};

const loadImage = (address: string, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const image = new Image();
  const limit = AbortSignal.any([signal, AbortSignal.timeout(loadLimit)]);
  const settled = new AbortController();
  const finish = (loaded: boolean) => {
    settled.abort();
    resolve(loaded);
  };
  image.addEventListener("load", () => finish(true), settled);
  image.addEventListener("error", () => finish(false), settled);
  limit.addEventListener(
    "abort",
    () => {
      finish(false);
      image.src = "";
    },
    settled
  );
  image.src = address;
  return promise;
};

/** Send events as images. Requests that the pixel does not support fail. */
export const createPixel = (settings: RequestSettings): Requests => {
  let round = new AbortController();
  const send = (event: Fields, kind: string) => {
    const { signal } = round;
    const address = new URL("/px.jpg", settings.apiUrl);
    address.search = describe(event, kind, settings).toString();
    const attempt = async (count: number): Promise<boolean> => {
      if (signal.aborted || !settings.allowed()) {
        return false;
      }
      if (await loadImage(address.href, signal)) {
        return true;
      }
      if (count >= settings.maxRetries) {
        return false;
      }
      const delay = Math.min(settings.initialRetryDelay * 2 ** count, 30_000);
      try {
        await pause(signal, delay);
      } catch {
        return false;
      }
      return attempt(count + 1);
    };
    return attempt(0);
  };
  return {
    cancel() {
      round.abort();
      round = new AbortController();
    },
    async post(path, payload): Promise<Reply> {
      const kind = kinds.get(path);
      const events = isFields(payload) ? [payload] : listOf(payload);
      const sent = kind
        ? await Promise.all(
            events.map((event) => (isFields(event) ? send(event, kind) : false))
          )
        : [false];
      return sent.every(Boolean)
        ? { data: null, ok: true, status: null }
        : { ok: false, retryable: true, status: null };
    },
  };
};
