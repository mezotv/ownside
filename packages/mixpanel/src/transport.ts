import { tryBeacon } from "@ownside/core/transport";
import { isFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { encodeBase64, encodeQuery } from "./encoding.js";

export interface TransportConfig {
  api_extra_query_params: Record<string, string | number | boolean>;
  api_method: string;
  api_payload_format: string;
  api_transport: string;
  img: boolean;
  ip: boolean;
  test: boolean;
  verbose: boolean;
  xhr_headers: Record<string, string>;
}
export interface RequestOptions {
  exempt?: boolean;
  method?: string;
  /** Accept a reply that is not JSON. */
  relaxed?: boolean;
  timeout?: number;
  transport?: string | undefined;
  verbose?: boolean;
}
export interface TransportHost {
  readonly config: TransportConfig;
  mayExempt: () => boolean;
  maySend: () => boolean;
  /** Tell the page about a failure through `error_reporter`. */
  report: (error: Error | string, cause?: Error) => void;
}

const toError = (cause: Error | string) =>
  cause instanceof Error ? cause : new Error(cause);

/** Send events and profile updates in the way that the options select. */
export const createTransport = (host: TransportHost) => {
  const active = new Set<Promise<null>>();
  const parameters = (
    options: RequestOptions,
    inBody: boolean,
    data: string
  ) => {
    const { config } = host;
    const verbose = options.verbose ?? config.verbose;
    const params: Fields = {};
    if (!inBody) {
      params.data = data;
    }
    if (config.test) {
      params.test = 1;
    }
    if (verbose) {
      params.verbose = 1;
    }
    if (config.img) {
      params.img = 1;
    }
    params.ip = config.ip ? 1 : 0;
    params._ = String(Date.now());
    return { ...params, ...config.api_extra_query_params };
  };
  const finish = (
    xhr: XMLHttpRequest,
    options: RequestOptions,
    started: number,
    done?: (result: Value) => void
  ) => {
    const { verbose } = options;
    if (xhr.status === 200) {
      if (!verbose) {
        done?.(Number(xhr.responseText));
        return;
      }
      let reply = parseValue(xhr.responseText);
      if (reply === undefined) {
        host.report(new SyntaxError("The reply is not valid JSON."));
        if (!options.relaxed) {
          return;
        }
        reply = xhr.responseText;
      }
      done?.(reply);
      return;
    }
    const expired =
      xhr.timeout > 0 && !xhr.status && Date.now() - started >= xhr.timeout;
    const error = expired
      ? "timeout"
      : `Bad HTTP status: ${xhr.status} ${xhr.statusText}`;
    host.report(error);
    // The minified release names the HTTP status "yc".
    done?.(verbose ? { error, status: 0, yc: xhr.status } : 0);
  };
  const post = (
    address: string,
    body: string | null,
    options: RequestOptions,
    done?: (result: Value) => void
  ) => {
    const { config } = host;
    const method = options.method ?? config.api_method;
    const xhr = new XMLHttpRequest();
    const { promise, resolve } = Promise.withResolvers<null>();
    xhr.open(method, address);
    const headers = { ...config.xhr_headers };
    if (method === "POST") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    for (const [name, value] of Object.entries(headers)) {
      xhr.setRequestHeader(name, value);
    }
    const started = Date.now();
    xhr.timeout = options.timeout ?? 0;
    xhr.withCredentials = true;
    xhr.addEventListener("loadend", () => {
      active.delete(promise);
      resolve(null);
      finish(xhr, options, started, done);
    });
    active.add(promise);
    xhr.send(body);
  };
  return {
    /** Encode a payload. Mixpanel's own hosts accept plain JSON. */
    encode(payload: Value) {
      const text = JSON.stringify(payload);
      return host.config.api_payload_format === "base64"
        ? encodeBase64(text)
        : text;
    },
    send(
      endpoint: string,
      data: string,
      options: RequestOptions = {},
      done?: (result: Value) => void
    ) {
      if (!(options.exempt ? host.mayExempt() : host.maySend())) {
        done?.(0);
        return false;
      }
      const { config } = host;
      const isPost = (options.method ?? config.api_method) === "POST";
      const transport = options.transport ?? config.api_transport;
      const params = parameters(options, isPost, data);
      const address = `${endpoint}?${encodeQuery(params)}`;
      const body = isPost ? `data=${encodeURIComponent(data)}` : null;
      if ("img" in params) {
        const image = document.createElement("img");
        image.src = address;
        document.body.append(image);
        return true;
      }
      if (isPost && transport.toLowerCase() === "sendbeacon") {
        const accepted = tryBeacon(address, body ?? "");
        done?.(accepted ? 1 : 0);
        return accepted;
      }
      try {
        const verbose = options.verbose ?? config.verbose;
        post(address, body, { ...options, verbose }, done);
        return true;
      } catch (error) {
        host.report(toError(error instanceof Error ? error : String(error)));
        return false;
      }
    },
    /** Wait for the requests that are under way. */
    async settled() {
      await Promise.allSettled(active);
    },
  };
};
export type Transport = ReturnType<typeof createTransport>;

/** The HTTP status of a failed delivery, or undefined when the server answered. */
export const failureOf = (result: Value) =>
  isFields(result) && "yc" in result ? Number(result.yc) : undefined;
export const isTimeout = (result: Value) =>
  isFields(result) && result.error === "timeout";
