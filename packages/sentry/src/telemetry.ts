import { typeAttributes, attributesSize } from "./attributes.js";
import type { TypedAttributes } from "./attributes.js";
import type { Client } from "./client.js";
import { seconds } from "./clock.js";
import { objectOf, isString } from "./detail.js";
import { telemetryEnvelope } from "./envelope.js";
import type { SerializedLog, SerializedMetric } from "./envelope.js";
import type { Attributes, User } from "./events.js";
import type { Hub } from "./hub.js";
import { isTemplate, parameterize } from "./normalize.js";
import type { Template } from "./normalize.js";
import { combineScopes } from "./scope.js";
import type { Scope } from "./scope.js";
import { scopeTraceRecord } from "./tracer.js";

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";
export interface Log {
  level: LogLevel;
  message: string | Template;
  attributes?: Attributes | undefined;
  severityNumber?: number | undefined;
}
export type MetricType = "counter" | "gauge" | "distribution";
export interface Metric {
  type: MetricType;
  name: string;
  value: number;
  unit?: string | undefined;
  attributes?: Attributes | undefined;
}

const severity: Record<LogLevel, number> = {
  debug: 5,
  error: 17,
  fatal: 21,
  info: 9,
  trace: 1,
  warn: 13,
};
const maxBytes = 800_000;
const kinds = {
  log: { limit: 100, sent: "flushLogs" },
  trace_metric: { limit: 1000, sent: "flushMetrics" },
} as const;
interface Items {
  log: SerializedLog;
  trace_metric: SerializedMetric;
}

/** Collect logs or metrics and send them every few seconds or when it is full. */
export class TelemetryBuffer<Kind extends keyof Items> {
  readonly #client: Client;
  readonly #kind: Kind;
  #items: Items[Kind][] = [];
  #bytes = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(client: Client, kind: Kind) {
    this.#client = client;
    this.#kind = kind;
    client.on("flush", () => this.flush());
    client.hub.onDispose(() => this.clear());
  }
  add(item: Items[Kind], bytes: number) {
    if (this.#items.length >= kinds[this.#kind].limit) {
      this.flush();
    }
    this.#items.push(item);
    this.#bytes += bytes;
    if (this.#bytes >= maxBytes) {
      this.flush();
      return;
    }
    const interval = this.#client.getOptions()._flushInterval ?? 5000;
    if (interval > 0) {
      this.#timer ??= setTimeout(() => this.flush(), interval);
    }
  }
  flush() {
    const items = this.#items;
    this.clear();
    if (items.length === 0) {
      return;
    }
    this.#client.emit(kinds[this.#kind].sent);
    void this.#client.sendEnvelope(
      telemetryEnvelope(
        this.#kind,
        // SAFETY: One buffer only ever holds the items of its own kind.
        items as SerializedLog[] | SerializedMetric[],
        this.#client.origin,
        this.#client.getDataCollectionOptions().userInfo
      )
    );
  }
  clear() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#items = [];
    this.#bytes = 0;
  }
}

let sequence = 0;
let previous: number | undefined;
/** Items from the same millisecond need a number to stay in order. */
const nextSequence = (time: number): TypedAttributes => {
  const now = Math.floor(time * 1000);
  sequence = previous === undefined || previous === now ? sequence : 0;
  previous = now;
  const value = sequence;
  sequence += 1;
  return { "sentry.timestamp.sequence": { type: "integer", value } };
};

/** The part of the replay integration that telemetry links to. */
export interface ReplayLink {
  getReplayId: (onlyIfSampled?: boolean) => string | undefined;
  getRecordingMode: () => string | undefined;
}
export const replayOf = (client: Client): ReplayLink | undefined => {
  const integration = client.getIntegrationByName("Replay");
  return integration && "getReplayId" in integration
    ? objectOf(integration)
    : undefined;
};

const enrich = (attributes: Attributes, client: Client, user: User) => {
  const result: Attributes = { ...attributes };
  const { email, id, username } = user;
  for (const [key, value] of Object.entries({
    "user.email": email,
    "user.id": id,
    "user.name": username,
  })) {
    if (value && !result[key]) {
      result[key] = value;
    }
  }
  const { environment, release } = client.getOptions();
  const { name, version } = client.getSdkMetadata()?.sdk ?? {};
  const replay = replayOf(client);
  const replayId = replay?.getReplayId(true);
  const buffering = replayId && replay?.getRecordingMode() === "buffer";
  for (const [key, value] of Object.entries({
    "sentry._internal.replay_is_buffering": buffering,
    "sentry.environment": environment,
    "sentry.release": release,
    "sentry.replay_id": replayId,
    "sentry.sdk.name": name,
    "sentry.sdk.version": version,
  })) {
    if (value) {
      result[key] = value;
    }
  }
  return result;
};

/** Lone surrogates would make the JSON invalid for the server. */
const wellFormed = (attributes: TypedAttributes): TypedAttributes =>
  Object.fromEntries(
    Object.entries(attributes).map(([key, attribute]) => [
      key.toWellFormed(),
      isString(attribute.value)
        ? { ...attribute, value: attribute.value.toWellFormed() }
        : attribute,
    ])
  );

const failed = Symbol("callback failed");
const change = <Item>(
  client: Client,
  category: string,
  item: Item,
  filter: ((item: Item) => Item | null) | undefined
) => {
  let result: Item | null | typeof failed = item;
  try {
    result = filter ? filter(item) : item;
  } catch {
    result = failed;
  }
  if (result === failed || !result) {
    client.recordDroppedEvent(
      result === failed ? "callback_error" : "before_send",
      category,
      1
    );
    return;
  }
  return result;
};

const scopeOf = (hub: Hub, scope: Scope) =>
  combineScopes([hub.globalScope, hub.isolationScope, scope]);

export const captureLog = (hub: Hub, log: Log, scope = hub.scope) => {
  const client = scope.getClient() ?? hub.client;
  if (!client) {
    return;
  }
  const { attributes: shared, user } = scopeOf(hub, scope);
  const attributes = enrich({ ...log.attributes }, client, user);
  const { message } = log;
  if (isTemplate(message)) {
    const values = message.__sentry_template_values__;
    if (values.length > 0) {
      attributes["sentry.message.template"] =
        message.__sentry_template_string__;
    }
    for (const [index, value] of values.entries()) {
      attributes[`sentry.message.parameter.${index}`] = value;
    }
  }
  if (scope.span) {
    attributes["sentry.trace.parent_span_id"] = scope.span.spanContext().spanId;
  }
  const prepared: Log = { ...log, attributes };
  client.emit("beforeCaptureLog", prepared);
  const final = change(
    client,
    "log_item",
    prepared,
    client.getOptions().beforeSendLog
  );
  if (!final) {
    return;
  }
  const timestamp = seconds();
  const merged = {
    ...typeAttributes(shared),
    ...typeAttributes(final.attributes, true),
  };
  client.emit("beforeSendAttributes", merged);
  const trace = scope.span?.spanContext().traceId;
  client.logs.add(
    {
      attributes: wellFormed({
        ...merged,
        ...nextSequence(timestamp),
      }),
      body: String(final.message).toWellFormed(),
      level: final.level,
      severity_number: final.severityNumber ?? severity[final.level],
      timestamp,
      trace_id: trace ?? scopeTraceRecord(scope).trace_id,
    },
    final.message.length * 2 + attributesSize(final.attributes)
  );
  client.emit("afterCaptureLog", final);
};

export const captureMetric = (hub: Hub, metric: Metric, scope = hub.scope) => {
  const client = scope.getClient() ?? hub.client;
  if (!client) {
    return;
  }
  const { attributes: shared, user } = scopeOf(hub, scope);
  const prepared: Metric = {
    ...metric,
    attributes: enrich({ ...metric.attributes }, client, user),
  };
  client.emit("processMetric", prepared);
  const final = change(
    client,
    "metric",
    prepared,
    client.getOptions().beforeSendMetric
  );
  if (!final) {
    return;
  }
  const timestamp = seconds();
  const merged = {
    ...typeAttributes(shared),
    ...typeAttributes(final.attributes, "skip-undefined"),
  };
  client.emit("beforeSendAttributes", merged);
  const context = scope.span?.spanContext();
  client.metrics.add(
    {
      attributes: { ...merged, ...nextSequence(timestamp) },
      name: final.name,
      span_id: context?.spanId,
      timestamp,
      trace_id: context?.traceId ?? scope.getPropagationContext().traceId,
      type: final.type,
      unit: final.unit,
      value: final.value,
    },
    final.name.length * 2 + 8 + attributesSize(final.attributes)
  );
  client.emit("afterCaptureMetric", final);
};

export interface MetricOptions {
  unit?: string;
  attributes?: Attributes;
  scope?: Scope;
}
/** The Sentry.logger namespace. */
export const createLogger = (hub: Hub) => {
  const at =
    (level: LogLevel) =>
    (
      message: string | Template,
      attributes?: Attributes,
      options: { scope?: Scope } = {}
    ) =>
      captureLog(hub, { attributes, level, message }, options.scope);
  return {
    debug: at("debug"),
    error: at("error"),
    fatal: at("fatal"),
    fmt: parameterize,
    info: at("info"),
    trace: at("trace"),
    warn: at("warn"),
  };
};
/** The Sentry.metrics namespace. */
export const createMetrics = (hub: Hub) => {
  const capture = (
    type: MetricType,
    name: string,
    value: number,
    { attributes, scope, unit }: MetricOptions = {}
  ) => captureMetric(hub, { attributes, name, type, unit, value }, scope);
  return {
    count: (name: string, value = 1, options?: MetricOptions) =>
      capture("counter", name, value, options),
    distribution: (name: string, value: number, options?: MetricOptions) =>
      capture("distribution", name, value, options),
    gauge: (name: string, value: number, options?: MetricOptions) =>
      capture("gauge", name, value, options),
  };
};
