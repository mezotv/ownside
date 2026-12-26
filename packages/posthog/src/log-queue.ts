import type { Host } from "./host.js";
import type { LogFilter, LogRecord, LogsOptions } from "./options.js";
import {
  describeService,
  encodeAttributes,
  nanoseconds,
  outcomeOf,
  retryWait,
  systemAttributes,
} from "./otlp.js";
import { libraryProperties, pageUrl } from "./page-properties.js";
import { withQuery } from "./queries.js";
import { isMissing } from "./values.js";
import type { Properties } from "./values.js";

const mostPerRequest = 100;
const mostConsoleRecords = 2048;
const mostNetworkFailures = 3;
const severities = {
  debug: ["DEBUG", 5],
  error: ["ERROR", 17],
  fatal: ["FATAL", 21],
  info: ["INFO", 9],
  trace: ["TRACE", 1],
  warn: ["WARN", 13],
} as const;

const applyFilters = (
  given: LogRecord,
  filters: LogFilter | LogFilter[] | undefined
): LogRecord | null => {
  let record: LogRecord | null = given;
  for (const filter of filters ? [filters].flat() : []) {
    record &&= filter(record);
  }
  return record?.body ? record : null;
};
const encodeRecord = (record: LogRecord, context: Properties, time: number) => {
  const [severityText, severityNumber] =
    severities[record.level ?? "info"] ?? severities.info;
  const timeUnixNano = nanoseconds(time);
  const encoded: Properties = {
    attributes: encodeAttributes({ ...context, ...record.attributes }),
    body: { stringValue: String(record.body).toWellFormed() },
    observedTimeUnixNano: timeUnixNano,
    severityNumber,
    severityText,
    timeUnixNano,
  };
  if (record.trace_id) {
    encoded.traceId = record.trace_id;
  }
  if (record.span_id) {
    encoded.spanId = record.span_id;
  }
  if (!isMissing(record.trace_flags)) {
    encoded.flags = record.trace_flags;
  }
  return encoded;
};

/** Describe the visitor and page that a record belongs to. */
export const logContext = (host: Host, flags: string[]): Properties => {
  const context: Properties = {};
  if (host.distinctId) {
    context.posthogDistinctId = host.distinctId;
  }
  const session = host.session?.check(true);
  if (session) {
    context.sessionId = session.sessionId;
    context["window.id"] = session.windowId;
    context.sessionStartTimestamp = String(session.sessionStartTimestamp);
    context.lastActivityTimestamp = String(session.lastActivityTimestamp);
  }
  context["url.full"] = pageUrl(host.config);
  if (flags.length > 0) {
    context.feature_flags = flags;
  }
  return context;
};

export interface LogQueueOptions {
  /** Names the source, and removes the rate limit, for console output. */
  console?: boolean;
  options: LogsOptions;
}
/** Collect log records and deliver them in batches. */
export class LogQueue {
  readonly #host: Host;
  readonly #options: LogsOptions;
  readonly #scope: string;
  readonly #service: ReturnType<typeof describeService>;
  readonly #interval: number;
  readonly #flushAt: number;
  readonly #mostPerInterval: number;
  readonly #mostWaiting: number;
  #records: Properties[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #sending = false;
  #batch = mostPerRequest;
  #failures = 0;
  #networkFailures = 0;
  #windowStart = 0;
  #inWindow = 0;
  /** Answers to requests from before a reset are ignored. */
  #generation = 0;

  constructor(
    host: Host,
    { console: fromConsole = false, options }: LogQueueOptions
  ) {
    this.#host = host;
    this.#options = options;
    this.#scope = fromConsole ? "console" : libraryProperties.$lib;
    this.#interval = options.flushIntervalMs ?? 3000;
    this.#flushAt = options.maxBufferSize ?? 100;
    this.#mostPerInterval = fromConsole
      ? Number.POSITIVE_INFINITY
      : (options.maxLogsPerInterval ?? 1000);
    this.#mostWaiting = Math.max(
      this.#flushAt,
      fromConsole ? mostConsoleRecords : this.#mostPerInterval
    );
    this.#service = describeService(
      {
        ...options,
        resourceAttributes: {
          ...systemAttributes(),
          ...options.resourceAttributes,
        },
        serviceName:
          options.serviceName ??
          (fromConsole ? "posthog-browser-logs" : undefined),
      },
      { name: libraryProperties.$lib, version: libraryProperties.$lib_version }
    );
  }

  add(given: LogRecord, context: () => Properties, time = Date.now()) {
    if (!this.#host.capturing || !given?.body) {
      return;
    }
    let record: LogRecord | null;
    try {
      record = applyFilters(given, this.#options.beforeSend);
    } catch (error) {
      this.#host.log.error("A log filter failed", String(error));
      return;
    }
    if (!record || !this.#admit()) {
      return;
    }
    if (this.#records.length >= this.#mostWaiting) {
      this.#records.shift();
    }
    this.#records.push(encodeRecord(record, context(), time));
    if (this.#records.length >= this.#flushAt) {
      this.flush();
    } else {
      this.#schedule(this.#interval);
    }
  }
  #admit() {
    const now = Date.now();
    const elapsed = now - this.#windowStart;
    if (elapsed >= this.#interval || elapsed < 0) {
      this.#windowStart = now;
      this.#inWindow = 0;
    }
    if (this.#inWindow >= this.#mostPerInterval) {
      if (this.#inWindow === this.#mostPerInterval) {
        this.#inWindow += 1;
        this.#host.log.warn("Logs are dropped because of their rate.");
      }
      return false;
    }
    this.#inWindow += 1;
    return true;
  }
  #schedule(delay: number) {
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.flush();
    }, delay);
  }
  #stopTimer() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #body(records: Properties[]): Properties {
    return {
      resourceLogs: [
        {
          resource: this.#service,
          scopeLogs: [
            {
              logRecords: records,
              scope: {
                name: this.#scope,
                version: libraryProperties.$lib_version,
              },
            },
          ],
        },
      ],
    };
  }
  get #url() {
    const { config, router } = this.#host;
    return withQuery(router.url("api", "/i/v1/logs"), { token: config.token });
  }
  flush() {
    if (this.#sending) {
      return;
    }
    this.#stopTimer();
    this.#sendUpTo(this.#records.length);
  }
  /** Send one batch after another, but leave records that arrive meanwhile. */
  #sendUpTo(remaining: number) {
    const batch = this.#records.slice(0, this.#batch);
    if (batch.length === 0 || remaining <= 0) {
      this.#failures = 0;
      this.#finish();
      return;
    }
    if (
      this.#networkFailures >= mostNetworkFailures &&
      navigator.onLine !== false
    ) {
      // The address cannot be reached, so wait for a change of network.
      this.#records.splice(0, batch.length);
      this.#failures += 1;
      this.#finish();
      return;
    }
    this.#sending = true;
    const generation = this.#generation;
    this.#host.send({
      batchKey: "logs",
      callback: ({ statusCode }) => {
        if (generation !== this.#generation) {
          return;
        }
        this.#sending = false;
        if (statusCode > 0) {
          this.#networkFailures = 0;
        } else if (navigator.onLine) {
          this.#networkFailures += 1;
        }
        this.#settle(statusCode, batch, remaining);
      },
      callbackOnDrop: true,
      compression: "best",
      data: this.#body(batch),
      method: "POST",
      url: this.#url,
    });
  }
  #settle(status: number, batch: Properties[], remaining: number) {
    const outcome = outcomeOf(status);
    if (outcome === "too-large" && batch.length > 1) {
      this.#batch = Math.max(1, Math.floor(batch.length / 2));
      this.#sendUpTo(remaining);
      return;
    }
    if (outcome === "retry") {
      this.#failures += 1;
      this.#finish();
      return;
    }
    this.#records = this.#records.filter((record) => !batch.includes(record));
    if (outcome === "refused") {
      this.#host.log.error("PostHog refused logs with status", status);
      this.#failures += 1;
      this.#finish();
      return;
    }
    if (outcome === "accepted") {
      this.#batch = Math.min(mostPerRequest, this.#batch + 1);
    }
    this.#sendUpTo(remaining - batch.length);
  }
  #finish() {
    if (this.#records.length > 0) {
      this.#stopTimer();
      this.#schedule(retryWait(this.#interval, this.#failures));
    }
  }

  /** Try again at once, because the network changed. */
  reconnect() {
    this.#networkFailures = 0;
    this.#failures = 0;
    this.flush();
  }
  /** Deliver everything while the page closes. */
  unload() {
    const records = this.#records.splice(0);
    if (records.length > 0) {
      this.#host.send({
        batchKey: "logs",
        compression: "best",
        data: this.#body(records),
        method: "POST",
        transport: "sendBeacon",
        url: this.#url,
      });
    }
  }
  clear() {
    this.#generation += 1;
    this.#stopTimer();
    this.#records = [];
    this.#sending = false;
    this.#failures = 0;
    this.#networkFailures = 0;
    this.#batch = mostPerRequest;
    this.#windowStart = 0;
  }
}
