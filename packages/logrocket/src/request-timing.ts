import { readTiming } from "./assets.js";
import type { Items } from "./items.js";

const mostEntries = 1000;
const mostPairs = 10_000;
const longestDelay = 10;
const kinds = new Set(["fetch", "xmlhttprequest"]);

interface OpenRequest {
  end?: number;
  kind: string;
  start: number;
  timing?: Items;
  url: string;
}
const withoutHash = (url: string, base?: string) => {
  if (!URL.canParse(url, base)) {
    return url;
  }
  const parsed = new URL(url, base);
  parsed.hash = "";
  return parsed.href;
};

/** Find the resource timing entry that belongs to a request the page made. */
export const createRequestTiming = (signal: AbortSignal) => {
  const open = new Map<string, OpenRequest>();
  const used = new WeakSet<PerformanceEntry>();
  let observed: PerformanceResourceTiming[] = [];
  const remember = (entries: PerformanceEntryList) => {
    for (const entry of entries) {
      if (
        entry instanceof PerformanceResourceTiming &&
        kinds.has(entry.initiatorType) &&
        !used.has(entry)
      ) {
        observed.push(entry);
      }
    }
    observed = observed.slice(-mostEntries);
  };
  const observer = globalThis.PerformanceObserver
    ? new PerformanceObserver((list) => remember(list.getEntries()))
    : undefined;
  observer?.observe({ entryTypes: ["resource"] });
  signal.addEventListener(
    "abort",
    () => {
      observer?.disconnect();
      open.clear();
      observed = [];
    },
    { once: true }
  );

  const canBelong = (
    entry: PerformanceResourceTiming,
    { end = Number.POSITIVE_INFINITY, start, timing }: OpenRequest
  ) => {
    const delay = entry.startTime - start;
    return (
      !timing && delay >= 0 && delay <= longestDelay && entry.startTime <= end
    );
  };
  /** Assign entries that fit exactly one request, until none is left. */
  const assign = (
    entries: PerformanceResourceTiming[],
    requests: [string, OpenRequest][]
  ) => {
    let hasProgress = true;
    while (hasProgress) {
      hasProgress = false;
      const matches = new Map<string, PerformanceResourceTiming[]>();
      for (const entry of entries.filter((candidate) => !used.has(candidate))) {
        const fitting = requests.filter(([, request]) =>
          canBelong(entry, request)
        );
        const [id] = fitting[0] ?? [];
        if (id !== undefined && fitting.length === 1) {
          matches.set(id, [...(matches.get(id) ?? []), entry]);
        }
      }
      for (const [id, [entry, ...others]] of matches) {
        const request = open.get(id);
        if (!entry || others.length > 0 || !request) {
          continue;
        }
        used.add(entry);
        request.timing = readTiming(entry, false);
        hasProgress = true;
      }
    }
    observed = observed.filter((entry) => !used.has(entry));
  };
  return {
    /** The request has ended. Its entry can be there already. */
    end(id: string) {
      const request = open.get(id);
      if (!request) {
        return;
      }
      request.end = performance.now();
      remember(observer?.takeRecords() ?? []);
      const named = performance.getEntriesByName(request.url, "resource");
      const entries = (named.length > 0 ? named : observed).filter(
        (entry): entry is PerformanceResourceTiming =>
          entry instanceof PerformanceResourceTiming &&
          entry.initiatorType === request.kind &&
          withoutHash(entry.name) === request.url
      );
      const requests = [...open].filter(
        ([, other]) =>
          !other.timing &&
          other.url === request.url &&
          other.kind === request.kind
      );
      if (entries.length * requests.length <= mostPairs) {
        assign(entries, requests);
      }
      for (const [key, { end, timing }] of requests) {
        if (timing && end !== undefined) {
          open.delete(key);
        }
      }
      return request.timing;
    },
    start(
      id: string,
      {
        base,
        initiator,
        start = performance.now(),
        url,
      }: {
        base: string;
        initiator: string;
        start?: number | undefined;
        url: string;
      }
    ) {
      const kind = initiator === "XHR" ? "xmlhttprequest" : "fetch";
      const [oldest] = open.keys();
      if (open.size >= mostEntries && oldest !== undefined) {
        open.delete(oldest);
      }
      open.set(id, { kind, start, url: withoutHash(url, base) });
    },
  };
};
export type RequestTiming = ReturnType<typeof createRequestTiming>;
