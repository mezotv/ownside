import { readHints } from "@ownside/core/hints";

import type { Fields, Settings } from "./types.js";

export const release = "616d7d37";
const target = "https://ct.pinterest.com/v3/";
export const automatic = (settings: Settings, restricted: boolean) => ({
  if: window.top !== window,
  is_eu: settings.isEU ?? true,
  is_restricted_region: restricted
    ? (settings.restrictedRegion ?? true)
    : undefined,
  loc: location.href,
  mh: release,
  ref: document.referrer,
  sh: screen.height,
  sw: screen.width,
});

// Skip optional details when leaving so pending conversions can reach fetch.
export const observeHints = (enabled: boolean) => {
  let { hidden } = document;
  const waits = new Set<() => void>();
  const hide = () => {
    hidden = true;
    for (const stop of waits) {
      stop();
    }
  };
  const visible = () => {
    if (document.hidden) {
      hide();
    } else {
      hidden = false;
    }
  };
  /** Wait briefly for an optional result. Give up at once when the visitor leaves. */
  const within = async <T>(task: Promise<T>, signal: AbortSignal) => {
    if (hidden || signal.aborted) {
      return null;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const finish = () => resolve(null);
    waits.add(finish);
    const timer = setTimeout(finish, 500);
    signal.addEventListener("abort", finish, { once: true });
    try {
      return await Promise.race([promise, task]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      waits.delete(finish);
    }
  };
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", visible);
  document.addEventListener("visibilitychange", visible);
  return {
    dispose() {
      hide();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    },
    async read(
      signal: AbortSignal
    ): Promise<NonNullable<Awaited<ReturnType<typeof readHints>>>> {
      if (!enabled || hidden || signal.aborted) {
        return {};
      }
      return (
        (await within(
          readHints([
            "architecture",
            "bitness",
            "brands",
            "mobile",
            "model",
            "platform",
            "platformVersion",
            "uaFullVersion",
          ]),
          signal
        )) ?? {}
      );
    },
    within,
  };
};

export interface Packet {
  tid: string;
  event: string;
  ad: ReturnType<typeof automatic>;
  pd?:
    | Fields
    | { aem_source: { em: string | undefined; ph: string | undefined } }
    | undefined;
  ed?: Fields | undefined;
  ov?: Fields | undefined;
  dep?: string | undefined;
  stc?: boolean | undefined;
}

export const serialize = (event: Packet, attempt: number) => {
  const params = new URLSearchParams();
  const ad = { ...event.ad, try: attempt > 1 ? String(attempt) : undefined };
  for (const [key, value] of Object.entries({ ...event, ad, cb: Date.now() })) {
    if (value !== undefined) {
      params.set(
        key,
        Object(value) === value ? JSON.stringify(value) : String(value)
      );
    }
  }
  return params;
};

const budget = 5000;
let inFlightBytes = 0;
type Options = RequestInit & { body?: string | URLSearchParams };

export const request = async (
  url: string,
  options: Options,
  signal: AbortSignal,
  timeout = budget
) => {
  const bytes = options.body
    ? new TextEncoder().encode(options.body.toString()).byteLength
    : 0;
  const keepalive = inFlightBytes + bytes <= 65_536;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeout);
  signal.addEventListener("abort", abort, { once: true });
  if (keepalive) {
    inFlightBytes += bytes;
  }
  try {
    signal.throwIfAborted();
    const response = await fetch(url, {
      ...options,
      keepalive,
      signal: controller.signal,
    });
    await response.text();
    return {
      headers: response.headers,
      ok: response.ok,
      retryAfter: response.headers.get("Retry-After"),
      status: response.status,
    };
  } catch {
    return { headers: null, ok: false, retryAfter: null, status: 0 };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    if (keepalive) {
      inFlightBytes -= bytes;
    }
  }
};

/** Ask for the IDs that Pinterest knows this visitor by. They arrive as reply headers. */
export const requestIds = async (
  tid: string,
  partner: Fields,
  known: boolean,
  signal: AbortSignal
) => {
  const params = new URLSearchParams({
    cb: String(Date.now()),
    dep: known ? "4,TAGS_RECEIVED" : "2,PAGE_LOAD",
    tid,
  });
  const { derived_epik: _, ...pd } = partner;
  if (Object.keys(pd).length) {
    params.set("pd", JSON.stringify(pd));
  }
  if (known) {
    params.set("stc", "true");
  }
  const { headers, ok } = await request(
    `https://ct.pinterest.com/user/?${params}`,
    { credentials: "include" },
    signal
  );
  return {
    derived_epik: (ok && headers?.get("Epik")) || undefined,
    pin_unauth: (ok && headers?.get("Pin-Unauth")) || undefined,
  };
};

export const attemptDelivery = (
  event: Packet,
  attempt: number,
  signal: AbortSignal,
  timeout = budget
) => {
  const params = serialize(event, attempt);
  const query = Array.from(
    params,
    ([key, value]) => `${key}=${encodeURIComponent(value)}`
  ).join("&");
  const url = `${target}?${query}`;
  return url.length < 2048
    ? request(url, { credentials: "include", method: "GET" }, signal, timeout)
    : request(
        target,
        { body: params, credentials: "include", method: "POST" },
        signal,
        timeout
      );
};

export const retryDelay = (status: number, retryAfter: string | null) => {
  if (!status || status >= 500) {
    return 1000;
  }
  if (status !== 429 || !retryAfter) {
    return;
  }
  const ms = Number(retryAfter) * 1000;
  const delay = Number.isFinite(ms) ? ms : Date.parse(retryAfter) - Date.now();
  return delay > 0 ? Math.max(1000, delay) : undefined;
};

const delay = async (milliseconds: number, signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const done = () => resolve(!signal.aborted);
  const timer = setTimeout(done, milliseconds);
  signal.addEventListener("abort", done, { once: true });
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", done);
  }
};

export const transport = () => {
  let retries = 0;
  return async (event: Packet, signal: AbortSignal) => {
    const started = Date.now();
    const result = await attemptDelivery(event, 1, signal);
    const hasId = [event.ed?.event_id, event.ed?.eid, event.ed?.eventID].some(
      (id) => id !== null && id !== undefined && String(id).trim()
    );
    const wait = retryDelay(result.status, result.retryAfter);
    if (
      !hasId ||
      result.ok ||
      signal.aborted ||
      !wait ||
      retries >= 3 ||
      Date.now() - started + wait >= budget
    ) {
      return result;
    }
    retries += 1;
    try {
      const elapsed = await delay(wait, signal);
      const remaining = budget - (Date.now() - started);
      if (!elapsed || signal.aborted || remaining <= 0) {
        return result;
      }
      return await attemptDelivery(event, 2, signal, remaining);
    } finally {
      retries -= 1;
    }
  };
};
