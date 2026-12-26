import { toBase64 } from "./cipher.js";
import { errorOf } from "./logger.js";

export interface Reply {
  error?: Error | undefined;
  /** Zero when no answer arrived. */
  status: number;
  text: string;
  timedOut: boolean;
  /** Address after redirects. */
  url: string;
}
export interface RequestSetup {
  body?: string;
  headers?: Record<string, string>;
  method?: "GET" | "HEAD" | "POST";
  timeout?: number;
  /** Send cookies to another origin. */
  withCredentials?: boolean;
}

const contentType = "application/json;charset=UTF-8";

/** Requests of one source. Its write key goes into every request. */
export class Requests {
  readonly #authorization: string;
  readonly #signal: AbortSignal;

  constructor(writeKey: string, signal: AbortSignal) {
    this.#authorization = `Basic ${toBase64(`${writeKey}:`)}`;
    this.#signal = signal;
  }

  /** Failures become a reply, so that callers can decide about a retry. */
  async send(url: string, setup: RequestSetup = {}): Promise<Reply> {
    const { body, headers, method = "GET", timeout = 10_000 } = setup;
    const limit = AbortSignal.timeout(timeout);
    try {
      const response = await fetch(url, {
        credentials: setup.withCredentials ? "include" : "same-origin",
        headers: {
          Accept: "application/json",
          ...(body !== undefined && { "Content-Type": contentType }),
          ...headers,
          Authorization: this.#authorization,
        },
        method,
        signal: AbortSignal.any([this.#signal, limit]),
        ...(body !== undefined && { body }),
      });
      const text = await response.text();
      const { status, statusText } = response;
      return {
        status,
        text,
        timedOut: false,
        url: response.url,
        ...(!response.ok && {
          error: new Error(
            `The request failed with status ${status} (${statusText}) for URL: ${url}. Response: ${text.trim()}`
          ),
        }),
      };
    } catch (error) {
      const kind = limit.aborted ? "timeout" : "error";
      return {
        error: new Error(
          `The request failed due to timeout or no connection (${kind}) at the client side for URL: ${url}`,
          { cause: errorOf(error) }
        ),
        status: 0,
        text: "",
        timedOut: limit.aborted,
        url: "",
      };
    }
  }
}
