import type { MetricDetails } from "./metrics.js";
import type { RequestReply } from "./options.js";
import { parseUrl } from "./urls.js";
import type { Properties } from "./values.js";

const prefix = "posthog.flags.request.";
const longBounds = [
  50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000,
  10_000,
];
const shortBounds = [5, 10, 25, ...longBounds];
/** The browser may report how a request was spent after its reply arrived. */
const entryWait = 5000;

type Record = (name: string, value: number, details: MetricDetails) => void;

const errorType = ({ error, statusCode }: RequestReply) => {
  if (statusCode) {
    return statusCode < 400 ? undefined : String(statusCode);
  }
  return error?.name === "AbortError" ? "timeout" : "_OTHER";
};
const describe = (url: string, reply: RequestReply) => {
  const error = errorType(reply);
  const attributes: Properties = {
    "server.address": (parseUrl(url)?.hostname ?? url).replace(
      /^\[(?<address>.*)\]$/u,
      "$<address>"
    ),
  };
  if (reply.statusCode) {
    attributes["http.response.status_code"] = reply.statusCode;
  }
  if (error) {
    attributes["error.type"] = error;
  }
  attributes["client.timezone"] =
    Intl.DateTimeFormat().resolvedOptions().timeZone;
  return attributes;
};
/** Another origin hides its details as zeros, so the order shows if they are real. */
const isAscending = (times: readonly number[]) =>
  times.every(
    (time, index) =>
      time > 0 && (index === 0 || time >= (times[index - 1] ?? 0))
  );

/** Measure one feature flag request. Only used when `metrics.flags` is on. */
export const timeFlagRequest = (url: string, record: Record) => {
  const started = performance.now();
  const name = parseUrl(url)?.href ?? url;
  let sent: number | undefined;
  let entry: PerformanceResourceTiming | undefined;
  let use: ((found: PerformanceResourceTiming) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lifetime = new AbortController();
  const stop = () => {
    clearTimeout(timer);
    lifetime.abort();
  };
  const read = (entries: PerformanceEntry[]) => {
    entry ??= entries
      .filter((item) => item instanceof PerformanceResourceTiming)
      .find((item) => item.name === name && item.startTime >= (sent ?? 0));
    if (entry && use) {
      stop();
      use(entry);
    }
  };
  const observer = new PerformanceObserver((list) => read(list.getEntries()));
  lifetime.signal.addEventListener("abort", () => observer.disconnect());

  const split = (
    found: PerformanceResourceTiming,
    finished: number,
    attributes: Properties
  ) => {
    const { startTime } = found;
    if (found.responseEnd < startTime) {
      return;
    }
    const end = Math.min(found.responseEnd, finished);
    const add = (part: string, value: number, bounds = shortBounds) =>
      record(`${prefix}${part}_duration`, value, {
        attributes,
        bounds,
        unit: "ms",
      });
    add("pre_send", startTime - started);
    add("network", end - startTime, longBounds);
    add("main_thread", finished - end);
    const secure = found.secureConnectionStart;
    const complete =
      found.workerStart <= 0 &&
      isAscending([
        startTime,
        found.fetchStart,
        found.domainLookupStart,
        found.domainLookupEnd,
        found.connectStart,
        found.connectEnd,
        found.requestStart,
        found.responseStart,
        end,
      ]) &&
      (!secure || isAscending([found.connectStart, secure, found.connectEnd]));
    if (!complete) {
      return;
    }
    const names = found.domainLookupEnd - found.domainLookupStart;
    const connect = found.connectEnd - found.connectStart;
    const details: Properties = {
      ...attributes,
      "posthog.connection.reused": found.connectEnd === found.fetchStart,
      ...(found.nextHopProtocol && {
        "posthog.connection.protocol": found.nextHopProtocol,
      }),
    };
    const parts: [string, number][] = [
      ["queue", found.requestStart - startTime - names - connect],
      ["dns", names],
      ["connect", connect],
      ...(secure
        ? ([["tls", found.connectEnd - secure]] satisfies [string, number][])
        : []),
      ["response_wait", found.responseStart - found.requestStart],
      ["download", end - found.responseStart],
    ];
    for (const [part, value] of parts) {
      record(`${prefix}${part}_duration`, value, {
        attributes: details,
        bounds: shortBounds,
        unit: "ms",
      });
    }
  };

  return {
    finish(reply: RequestReply) {
      const finished = performance.now();
      const attributes = describe(url, reply);
      record(`${prefix}duration`, finished - started, {
        attributes,
        bounds: longBounds,
        unit: "ms",
      });
      if (!reply.statusCode || sent === undefined) {
        stop();
        return;
      }
      use = (found) => split(found, finished, attributes);
      timer = setTimeout(stop, entryWait);
      read(observer.takeRecords());
    },
    onSend() {
      sent = performance.now();
      observer.observe({ entryTypes: ["resource"] });
    },
    stop,
  };
};
