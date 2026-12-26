import { serializeSpan } from "./attributes.js";
import type { Client } from "./client.js";
import { containerItem } from "./envelope.js";
import type { EnvelopeItem } from "./envelope.js";
import type {
  EventHint,
  MaybeEvent,
  SentryEvent,
  StaticSpan,
} from "./events.js";
import { names } from "./names.js";
import { isIgnoredSpan } from "./sampling.js";
import { guarded } from "./settle.js";
import type { Eventually } from "./settle.js";
import { changeSpan, isStaticCallback, toStreamed } from "./span-stream.js";

/** View a transaction as the span that it was made from. */
const rootSpan = (event: SentryEvent): StaticSpan => {
  const trace = event.contexts?.trace ?? {};
  return {
    data: trace.data ?? {},
    description: event.transaction,
    is_segment: true,
    measurements: event.measurements,
    op: trace.op,
    origin: trace.origin,
    parent_span_id: trace.parent_span_id,
    span_id: trace.span_id ?? "",
    start_timestamp: event.start_timestamp ?? 0,
    status: trace.status ?? "ok",
    timestamp: event.timestamp,
    trace_id: trace.trace_id ?? "",
  };
};
const applyRoot = (event: SentryEvent, span: StaticSpan): SentryEvent => {
  const data = { ...span.data };
  if (span.profile_id) {
    data[names.profileId] = span.profile_id;
  }
  if (span.exclusive_time) {
    data[names.exclusiveTime] = span.exclusive_time;
  }
  const { op, origin, parent_span_id, span_id, status, trace_id } = span;
  return {
    ...event,
    contexts: {
      ...event.contexts,
      trace: { data, op, origin, parent_span_id, span_id, status, trace_id },
    },
    measurements: span.measurements,
    start_timestamp: span.start_timestamp,
    timestamp: span.timestamp,
    transaction: span.description,
  };
};

const changeSpans = (client: Client, event: SentryEvent): MaybeEvent => {
  const { beforeSendSpan, ignoreSpans } = client.getOptions();
  const callback = isStaticCallback(beforeSendSpan)
    ? beforeSendSpan
    : undefined;
  if (!callback && !ignoreSpans) {
    return event;
  }
  const ignored = (span: StaticSpan) =>
    isIgnoredSpan({ ...span, attributes: span.data }, ignoreSpans);
  const root = rootSpan(event);
  if (ignored(root)) {
    return null;
  }
  const result = callback
    ? applyRoot(event, changeSpan(root, callback))
    : event;
  if (!result.spans) {
    return result;
  }
  const kept: StaticSpan[] = [];
  for (const span of result.spans) {
    if (ignored(span)) {
      for (const child of result.spans) {
        if (span.parent_span_id && child.parent_span_id === span.span_id) {
          child.parent_span_id = span.parent_span_id;
        }
      }
    } else {
      kept.push(callback ? changeSpan(span, callback) : span);
    }
  }
  const dropped = result.spans.length - kept.length;
  if (dropped > 0) {
    client.recordDroppedEvent("before_send", "span", dropped);
  }
  result.spans = kept;
  return result;
};

/** Apply the callbacks that can change or drop an event just before it is sent. */
export const beforeSending = (
  client: Client,
  event: SentryEvent,
  hint: EventHint,
  onError: () => void
): Eventually<MaybeEvent> => {
  const { beforeSend, beforeSendTransaction } = client.getOptions();
  const call = (
    change: NonNullable<typeof beforeSend>,
    item: SentryEvent
  ): Eventually<MaybeEvent> =>
    guarded(
      () => change(item, hint),
      () => {
        onError();
        return null;
      }
    );
  if (event.type === undefined) {
    return beforeSend ? call(beforeSend, event) : event;
  }
  if (event.type !== "transaction") {
    return event;
  }
  const changed = changeSpans(client, event);
  if (!changed || !beforeSendTransaction) {
    return changed;
  }
  if (changed.spans) {
    changed.sdkProcessingMetadata = {
      ...event.sdkProcessingMetadata,
      spanCountBeforeProcessing: changed.spans.length,
    };
  }
  return call(beforeSendTransaction, changed);
};

const isAi = ({ op }: StaticSpan) => op?.startsWith("gen_ai.") ?? false;
/** Generative AI spans go in the streamed format, even with a transaction. */
export const takeGenAiSpans = (
  event: SentryEvent,
  client: Client
): EnvelopeItem | undefined => {
  if (
    client.streaming ||
    event.type !== "transaction" ||
    !event.sdkProcessingMetadata?.hasGenAiSpans
  ) {
    return;
  }
  const spans = event.spans?.filter(isAi) ?? [];
  if (spans.length === 0) {
    return;
  }
  event.spans = event.spans?.filter((span) => !isAi(span)) ?? [];
  return containerItem(
    "span",
    spans.map((span) => serializeSpan(toStreamed(span))),
    client.getDataCollectionOptions().userInfo
  );
};
