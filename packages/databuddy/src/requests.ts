import { pause } from "@ownside/core/async";
import { parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export const defaultApi = "https://basket.databuddy.cc";
const longestRetry = 30_000;

export type Reply =
  | { data: Value; headers?: Headers; ok: true; status: number | null }
  | {
      data?: Value;
      ok: false;
      retryAfter?: number;
      retryable: boolean;
      status: number | null;
    };
export interface PostOptions {
  body?: BodyInit;
  keepalive?: boolean;
  /** Set to an empty record to leave out the content type. */
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** The limit for all attempts together, in ms. Defaults to 10 seconds. */
  timeout?: number;
}
export interface RequestSettings {
  allowed: () => boolean;
  apiUrl: string;
  initialRetryDelay: number;
  maxRetries: number;
  query: Record<string, string>;
}

const isTemporary = (status: number) =>
  [408, 425, 429].includes(status) || status >= 500;

/** Read a delay in seconds or a date. The result is in ms, at most five minutes. */
export const readRetryAfter = (headers: Headers) => {
  const text = headers.get("retry-after");
  if (!text) {
    return;
  }
  const seconds = Number(text);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(text) - Date.now();
  return delay >= 0 ? Math.min(delay, 300_000) : undefined;
};
export const readRefusal = ({ headers, status }: Response) => {
  const retryable = isTemporary(status);
  const retryAfter = retryable ? readRetryAfter(headers) : undefined;
  return retryAfter === undefined ? { retryable } : { retryAfter, retryable };
};

const aborted: Reply = { ok: false, retryable: false, status: null };

/** Post to the Databuddy API and try again after temporary failures. */
export const createRequests = (settings: RequestSettings) => {
  let round = new AbortController();
  const post = (
    path: string,
    payload: Value,
    query: Fields = {},
    options: PostOptions = {}
  ): Promise<Reply> => {
    const { timeout = 10_000 } = options;
    const deadline = Date.now() + timeout;
    const limit = AbortSignal.timeout(timeout);
    const cancelled = AbortSignal.any(
      options.signal ? [round.signal, options.signal] : [round.signal]
    );
    const signal = AbortSignal.any([cancelled, limit]);
    const init: RequestInit = {
      body: options.body ?? JSON.stringify(payload),
      credentials: "omit",
      headers: options.headers ?? {
        "Content-Type": "text/plain;charset=UTF-8",
      },
      keepalive: options.keepalive ?? false,
      method: "POST",
      signal,
    };
    const search = new URLSearchParams(
      Object.entries({ ...query, ...settings.query }).map(([name, value]) => [
        name,
        String(value),
      ])
    ).toString();
    const address = `${settings.apiUrl}${path}${search ? `?${search}` : ""}`;
    const interrupted = (): Reply => ({
      ...aborted,
      retryable: limit.aborted && !cancelled.aborted,
    });
    const attempt = async (count: number): Promise<Reply> => {
      const again = async (failure: Reply, retryAfter = 0) => {
        if (count >= settings.maxRetries) {
          return failure;
        }
        const jitter = 0.85 + Math.random() * 0.3;
        const delay = settings.initialRetryDelay * 2 ** count * jitter;
        try {
          await pause(signal, Math.max(retryAfter, delay));
        } catch {
          return interrupted();
        }
        return attempt(count + 1);
      };
      if (signal.aborted || !settings.allowed()) {
        return interrupted();
      }
      let response: Response;
      let text: string;
      try {
        response = await fetch(address, init);
        text = await response.text();
      } catch {
        return signal.aborted
          ? interrupted()
          : again({ ok: false, retryable: true, status: null });
      }
      if (signal.aborted) {
        return interrupted();
      }
      const { headers, ok, status } = response;
      const data = text ? (parseValue(text) ?? text) : null;
      if (ok) {
        return { data, headers, ok, status };
      }
      const refusal = readRefusal(response);
      const { retryAfter, retryable } = refusal;
      const failure: Reply = { data, ok, status, ...refusal };
      const isSoon =
        retryAfter === undefined ||
        (retryAfter <= longestRetry && Date.now() + retryAfter < deadline);
      return retryable && isSoon ? again(failure, retryAfter) : failure;
    };
    return attempt(0);
  };
  return {
    /** Abort every request that is waiting for an answer or for another attempt. */
    cancel() {
      round.abort();
      round = new AbortController();
    },
    post,
  };
};
export type Requests = Pick<
  ReturnType<typeof createRequests>,
  "cancel" | "post"
>;
