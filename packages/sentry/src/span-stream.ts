import { fillAttributes, serializeSpan, spanSize } from "./attributes.js";
import type { SerializedSpan } from "./attributes.js";
import type { Client } from "./client.js";
import { objectOf, inspect, isFinite, isString, member } from "./detail.js";
import type { Detail } from "./detail.js";
import { spanEnvelope } from "./envelope.js";
import type { Attributes, Contexts, StaticSpan } from "./events.js";
import { names } from "./names.js";
import type {
  BeforeSendSpan,
  Integration,
  StaticSpanCallback,
} from "./options.js";
import { warn } from "./patch.js";
import type { Span, StreamedSpan } from "./quiet-span.js";
import { combineScopes } from "./scope.js";
import type { ScopeData } from "./scope.js";

const flushInterval = 5000;
const segmentDelay = 500;
const maxSpans = 1000;
const maxBytes = 5_000_000;

export const isStaticCallback = (
  change: BeforeSendSpan | StaticSpanCallback | undefined
): change is StaticSpanCallback =>
  change !== undefined && "_static" in change && change._static;

/** Mark a beforeSendSpan callback as one for the static lifecycle. */
export const withStaticSpan = (
  change: (span: StaticSpan) => StaticSpan
): StaticSpanCallback =>
  // SAFETY: The call adds the one member that sets the two types apart.
  Object.defineProperty(change, "_static", {
    configurable: true,
    value: true,
  }) as StaticSpanCallback;
export const withStreamedSpan = (change: BeforeSendSpan) => change;

let warned = false;
/** Apply beforeSendSpan. A span cannot be dropped this way, only changed. */
export const changeSpan = <Item>(span: Item, change: (span: Item) => Item) => {
  try {
    const changed: Item | null | undefined = change(span);
    if (changed) {
      return changed;
    }
  } catch {
    // Send the span unmodified.
    return span;
  }
  if (!warned) {
    warned = true;
    warn("[Sentry] beforeSendSpan cannot drop spans. Use ignoreSpans instead.");
  }
  return span;
};

/** Attributes that every span of a segment repeats. */
const commonAttributes = (
  span: Span,
  client: Client,
  scope: ScopeData,
  includeScope = true
): Attributes => {
  const segment = span.root.getSpanJSON();
  const { environment, release } = client.getOptions();
  const sdk = client.getSdkMetadata()?.sdk;
  return {
    [names.environment]: environment || "production",
    [names.release]: release,
    "sentry.sdk.name": sdk?.name,
    "sentry.sdk.version": sdk?.version,
    "sentry.segment.id": segment.span_id,
    "sentry.segment.name": segment.name,
    "sentry.trace_lifecycle": "stream",
    "user.email": scope.user.email,
    "user.id": scope.user.id,
    "user.ip_address": scope.user.ip_address,
    "user.name": scope.user.username,
    ...(includeScope ? scope.attributes : undefined),
  };
};

const versionOf = (contexts: Detail, framework: string) => {
  const version = member(member(contexts, framework), "version");
  return isString(version) || isFinite(version) ? version : undefined;
};
const contextAttributes = (given: Contexts): Attributes => {
  const contexts = inspect(given);
  const read = (context: string, key: string) =>
    member(member(contexts, context), key);
  const type = member(read("state", "state"), "type");
  return {
    "http.response.body.size": read("response", "body_size"),
    "http.response.status_code": read("response", "status_code"),
    "sentry.profile_id": read("profile", "profile_id") || undefined,
    "sentry.profiler_id": read("profile", "profiler_id") || undefined,
    ...objectOf(member(contexts, "cloud_resource")),
    "angular.version": versionOf(contexts, "angular"),
    "culture.locale": read("culture", "locale") || undefined,
    "culture.timezone": read("culture", "timezone") || undefined,
    "react.version": versionOf(contexts, "react"),
    "state.type": isString(type) ? type : undefined,
  };
};

/** Serialize a span after the last change that anyone can make to it. */
const finishSpan = (span: StreamedSpan, client: Client) => {
  const serialized = serializeSpan(span);
  client.emit("beforeSendAttributes", serialized.attributes);
  return serialized;
};

const captureSpan = (span: Span, client: Client): SerializedSpan => {
  const json: StreamedSpan = span.getSpanJSON();
  json.attributes = { ...json.attributes };
  const scope = combineScopes([
    client.hub.globalScope,
    span.isolationScope,
    span.scope,
  ]);
  fillAttributes(json, commonAttributes(span, client, scope));
  client.emit("preprocessSpan", json);
  if (json.is_segment) {
    fillAttributes(json, contextAttributes(scope.contexts));
    const integrations = client.getIntegrationNames();
    if (integrations.length > 0) {
      fillAttributes(json, { "sentry.sdk.integrations": integrations });
    }
    client.emit("processSegmentSpan", json);
  }
  client.emit("processSpan", json);
  const { beforeSendSpan } = client.getOptions();
  return finishSpan(
    client.streaming && beforeSendSpan && !isStaticCallback(beforeSendSpan)
      ? changeSpan(json, beforeSendSpan)
      : json,
    client
  );
};

export const toStreamed = (span: StaticSpan): StreamedSpan => ({
  attributes: { ...span.data },
  end_timestamp: span.timestamp,
  is_segment: false,
  links: span.links,
  name: span.description || "",
  parent_span_id: span.parent_span_id,
  span_id: span.span_id,
  start_timestamp: span.start_timestamp,
  status:
    !span.status || ["ok", "cancelled"].includes(span.status) ? "ok" : "error",
  trace_id: span.trace_id,
});

const send = (spans: SerializedSpan[], segment: Span, client: Client) => {
  void client.sendEnvelope(
    spanEnvelope(
      spans,
      client.hub.tracer.contextOf(segment),
      client.origin,
      client.getDataCollectionOptions().userInfo
    )
  );
};

/** Send one span on its own, outside any segment. Web vitals use this. */
export const sendStandalone = (span: Span, client: Client) => {
  const { beforeSendSpan } = client.getOptions();
  if (!client.streaming && isStaticCallback(beforeSendSpan)) {
    const json = span.getStaticSpanJSON();
    const scope = combineScopes([
      client.hub.globalScope,
      span.isolationScope,
      span.scope,
    ]);
    const common = commonAttributes(span, client, scope, false);
    for (const [key, value] of Object.entries(common)) {
      if (value !== undefined && value !== null && !(key in json.data)) {
        json.data[key] = value;
      }
    }
    send(
      [finishSpan(toStreamed(changeSpan(json, beforeSendSpan)), client)],
      span,
      client
    );
    return;
  }
  send([captureSpan(span, client)], span.root, client);
};

interface Bucket {
  segment: Span;
  spans: SerializedSpan[];
  size: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Collect finished spans per trace and send them in batches. */
export const spanStreamingIntegration = (
  options: { flushOnSegmentEnd?: boolean } = {}
): Integration => ({
  name: "SpanStreaming",
  setup(client) {
    if (!client.streaming) {
      return;
    }
    const buckets = new Map<string, Bucket>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const flush = (traceId: string) => {
      const bucket = buckets.get(traceId);
      if (bucket) {
        clearTimeout(bucket.timer);
        buckets.delete(traceId);
        send(bucket.spans, bucket.segment, client);
      }
    };
    client.on("afterSpanEnd", (span) => {
      if (!span.sampled) {
        return;
      }
      const { traceId } = span.spanContext();
      const serialized = captureSpan(span, client);
      let bucket = buckets.get(traceId);
      if (!bucket) {
        const timer = setTimeout(() => flush(traceId), flushInterval);
        bucket = { segment: span.root, size: 0, spans: [], timer };
        buckets.set(traceId, bucket);
      }
      bucket.spans.push(serialized);
      bucket.size += spanSize(serialized);
      if (bucket.spans.length >= maxSpans || bucket.size >= maxBytes) {
        flush(traceId);
      }
    });
    client.on("flushTraceSpans", flush);
    client.on("flush", () => {
      for (const traceId of buckets.keys()) {
        flush(traceId);
      }
    });
    const clear = () => {
      for (const { timer } of buckets.values()) {
        clearTimeout(timer);
      }
      for (const timer of timers) {
        clearTimeout(timer);
      }
      buckets.clear();
    };
    client.on("close", clear);
    client.hub.onDispose(clear);
    if (options.flushOnSegmentEnd ?? true) {
      client.on("afterSegmentSpanEnd", (segment) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          flush(segment.spanContext().traceId);
        }, segmentDelay);
        timers.add(timer);
      });
    }
  },
});
