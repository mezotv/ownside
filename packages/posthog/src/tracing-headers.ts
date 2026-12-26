import { wrapMethod } from "@ownside/replay/patch";

import type { Feature, Host } from "./host.js";
import { isOwnRequest } from "./own-requests.js";
import { parseUrl } from "./urls.js";
import { isText } from "./values.js";

const names = {
  distinctId: "X-POSTHOG-DISTINCT-ID",
  sessionId: "X-POSTHOG-SESSION-ID",
  traceparent: "traceparent",
  windowId: "X-POSTHOG-WINDOW-ID",
};

const randomHex = (size: number): string => {
  const text = [...crypto.getRandomValues(new Uint8Array(size))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  // The trace format forbids IDs that contain only zeros.
  return /^0+$/u.test(text) ? randomHex(size) : text;
};
const createTrace = () => `00-${randomHex(16)}-${randomHex(8)}-01`;

const isTarget = (targets: readonly string[], url: URL) =>
  targets.some((target) =>
    target.includes("://")
      ? URL.parse(target)?.origin === url.origin
      : target.toLowerCase() === url.hostname
  );

interface TracedMethod {
  /** OpenTelemetry marks the methods that it replaces. */
  __wrapped?: boolean;
}
type TracedWindow = Record<symbol, { propagation?: object } | undefined>;
const usesOpenTelemetry = (method: TracedMethod) => {
  // SAFETY: OpenTelemetry registers its API on the global object under this symbol.
  const page = globalThis as TracedWindow;
  const api = page[Symbol.for("opentelemetry.js.api.1")];
  return Boolean(method.__wrapped && api?.propagation);
};

/** Tell the site's own servers which visitor and session a request belongs to. */
export class TracingHeaders implements Feature {
  readonly #host: Host;
  #stops: (() => void)[] = [];

  constructor(host: Host) {
    this.#host = host;
  }
  get #hosts() {
    const { config } = this.#host;
    const given =
      config.tracing_headers ??
      config.addTracingHeaders ??
      config.__add_tracing_headers;
    return Array.isArray(given) && given.length === 0 ? undefined : given;
  }
  get #targets() {
    const { trace_propagation_targets: targets } = this.#host.config;
    return Array.isArray(targets)
      ? targets.filter((target) => isText(target) && target !== "")
      : [];
  }

  start() {
    this.onOptions();
  }
  onOptions() {
    const wanted = Boolean(this.#hosts) || this.#targets.length > 0;
    if (!wanted) {
      this.dispose();
    } else if (this.#stops.length === 0) {
      this.#stops = [this.#watchFetch(), ...this.#watchXhr()];
    }
  }
  dispose() {
    for (const stop of this.#stops) {
      stop();
    }
    this.#stops = [];
  }

  /** Headers for this address. An undefined value removes the page's own one. */
  #identify(url: URL): Map<string, string | undefined> {
    const hosts = this.#hosts;
    const matches = Array.isArray(hosts)
      ? hosts.includes(url.hostname)
      : Boolean(hosts);
    const { capturing, consent, distinctId, session } = this.#host;
    if (!matches || !capturing) {
      return new Map();
    }
    const known = consent.cookieless ? undefined : session?.check(true);
    return new Map([
      [
        names.distinctId,
        consent.cookieless ? undefined : distinctId || undefined,
      ],
      [names.sessionId, known?.sessionId],
      [names.windowId, known?.windowId],
    ]);
  }
  #mayTrace(url: URL) {
    return this.#host.capturing && isTarget(this.#targets, url);
  }
  /** Add the headers for this address. Returns whether anything changed. */
  #apply(url: URL, headers: Headers) {
    const identity = this.#identify(url);
    const traces = !headers.has(names.traceparent) && this.#mayTrace(url);
    for (const [name, value] of identity) {
      if (value) {
        headers.set(name, value);
      } else {
        headers.delete(name);
      }
    }
    if (traces) {
      headers.set(names.traceparent, createTrace());
    }
    return identity.size > 0 || traces;
  }

  #watchFetch() {
    return wrapMethod(window, "fetch", (original) => {
      const replacement: typeof fetch = (input, init) => {
        const isRequest = input instanceof Request;
        const url = isOwnRequest()
          ? undefined
          : parseUrl(isRequest ? input.url : String(input));
        if (!url) {
          return original.call(window, input, init);
        }
        if (isRequest || init instanceof Request) {
          const request = new Request(input, init);
          this.#apply(url, request.headers);
          return original.call(window, request);
        }
        const headers = new Headers(init?.headers);
        return this.#apply(url, headers)
          ? original.call(window, input, { ...init, headers })
          : original.call(window, input, init);
      };
      return replacement;
    });
  }

  #watchXhr() {
    const { prototype } = XMLHttpRequest;
    const untraced = new WeakMap<XMLHttpRequest, URL>();
    const identify = (url: URL) => this.#identify(url);
    const mayTrace = (url: URL) => this.#mayTrace(url);
    const stopOpen = wrapMethod(prototype, "open", (original) => {
      const open = function open(
        this: XMLHttpRequest,
        method: string,
        address: string | URL,
        isAsync = true,
        user?: string | null,
        secret?: string | null
      ) {
        untraced.delete(this);
        original.call(this, method, address, isAsync, user, secret);
        const url = isOwnRequest() ? undefined : parseUrl(String(address));
        if (!url) {
          return;
        }
        for (const [name, value] of identify(url)) {
          if (value) {
            this.setRequestHeader(name, value);
          }
        }
        untraced.set(this, url);
      };
      return open;
    });
    const stopHeader = wrapMethod(
      prototype,
      "setRequestHeader",
      (original) =>
        function setRequestHeader(this: XMLHttpRequest, name, value) {
          if (String(name).toLowerCase() === names.traceparent) {
            untraced.delete(this);
          }
          original.call(this, name, value);
        }
    );
    const stopSend = wrapMethod(prototype, "send", (original) => {
      // SAFETY: Tracing tools add this mark to the functions they install.
      const instrumented = original as TracedMethod;
      return function send(this: XMLHttpRequest, body) {
        const url = untraced.get(this);
        untraced.delete(this);
        if (
          url &&
          mayTrace(url) &&
          !(url.origin === location.origin && usesOpenTelemetry(instrumented))
        ) {
          this.setRequestHeader(names.traceparent, createTrace());
        }
        original.call(this, body);
      };
    });
    return [stopOpen, stopHeader, stopSend];
  }
}
