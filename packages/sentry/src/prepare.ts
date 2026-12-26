import type { Client } from "./client.js";
import { hexId } from "./clock.js";
import { inspect, inspectRecord, isString } from "./detail.js";
import type { Loose } from "./detail.js";
import type {
  Mechanism,
  EventHint,
  MaybeEvent,
  SentryEvent,
  EventProcessor,
  StackFrame,
} from "./events.js";
import { normalizeRecord } from "./normalize.js";
import { combineScopes } from "./scope.js";
import type { Scope } from "./scope.js";
import { guarded, chain } from "./settle.js";
import type { Eventually } from "./settle.js";
import { traceRecord } from "./span.js";
import type { StackParser } from "./stack.js";

declare global {
  // The build plugins publish these maps from a stack to a debug id.
  var _sentryDebugIds: Record<string, string> | undefined;
  var _debugIds: Record<string, string> | undefined;
}

const framesIn = (event: SentryEvent): StackFrame[] =>
  event.exception?.values?.flatMap(
    ({ stacktrace }) => stacktrace?.frames ?? []
  ) ?? [];

const knownFiles = new Map<string, string | undefined>();
const fileOf = (stack: string, parser: StackParser) => {
  if (!knownFiles.has(stack)) {
    const frame = parser(stack).findLast(({ filename }) => filename);
    knownFiles.set(stack, frame?.filename);
  }
  return knownFiles.get(stack);
};
export const debugIds = (parser: StackParser) => {
  const ids = new Map<string, string>();
  const entries = Object.entries({
    ...globalThis._sentryDebugIds,
    ...globalThis._debugIds,
  });
  for (const [stack, id] of entries) {
    const file = fileOf(stack, parser);
    if (file) {
      ids.set(file, id);
    }
  }
  return ids;
};
const addDebugIds = (event: SentryEvent, parser: StackParser) => {
  const ids = debugIds(parser);
  for (const frame of framesIn(event)) {
    const id = ids.get(frame.filename ?? "");
    if (id) {
      frame.debug_id = id;
    }
  }
};
/** Move debug ids from the frames to the list that Sentry resolves them from. */
const collectImages = (event: SentryEvent) => {
  const files = new Map<string, string>();
  for (const frame of framesIn(event)) {
    const file = frame.abs_path || frame.filename;
    if (frame.debug_id) {
      if (file) {
        files.set(file, frame.debug_id);
      }
      Reflect.deleteProperty(frame, "debug_id");
    }
  }
  if (files.size > 0) {
    event.debug_meta = {
      ...event.debug_meta,
      images: [
        ...(event.debug_meta?.images ?? []),
        ...[...files].map(([file, id]) => ({
          code_file: file,
          debug_id: id,
          type: "sourcemap",
        })),
      ],
    };
  }
};

const shortenValues = (event: SentryEvent, limit: number | undefined) => {
  if (!limit) {
    return;
  }
  const cut = (text: string) =>
    text.length > limit ? `${text.slice(0, limit)}...` : text;
  if (event.request?.url) {
    event.request.url = cut(event.request.url);
  }
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) {
      exception.value = cut(exception.value);
    }
  }
};

const applyScopes = (
  event: SentryEvent,
  client: Client,
  hint: EventHint,
  scope: Scope,
  isolation: Scope
) => {
  const data = combineScopes([client.hub.globalScope, isolation, scope]);
  const attachments = [...(hint.attachments ?? []), ...data.attachments];
  if (attachments.length > 0) {
    hint.attachments = attachments;
  }
  const { contexts, extra, level, tags, transactionName, user } = data;
  if (Object.keys(extra).length > 0) {
    event.extra = { ...extra, ...event.extra };
  }
  if (Object.keys(tags).length > 0) {
    event.tags = { ...tags, ...event.tags };
  }
  if (Object.keys(user).length > 0) {
    event.user = { ...user, ...event.user };
  }
  if (Object.keys(contexts).length > 0) {
    event.contexts = { ...contexts, ...event.contexts };
  }
  if (level) {
    event.level = level;
  }
  if (transactionName && event.type !== "transaction") {
    event.transaction = transactionName;
  }
  const own = inspect(event.fingerprint);
  const fingerprint = [
    ...(isString(own) ? [own] : (event.fingerprint ?? [])),
    ...data.fingerprint,
  ];
  if (fingerprint.length > 0) {
    event.fingerprint = fingerprint;
  } else {
    Reflect.deleteProperty(event, "fingerprint");
  }
  const breadcrumbs = [...(event.breadcrumbs ?? []), ...data.breadcrumbs];
  event.breadcrumbs = breadcrumbs.length > 0 ? breadcrumbs : undefined;
  event.sdkProcessingMetadata = {
    ...event.sdkProcessingMetadata,
    ...data.sdkProcessingMetadata,
  };
  return data.eventProcessors;
};

const applySpan = (event: SentryEvent, client: Client, scope: Scope) => {
  const { span } = scope;
  if (!span) {
    return;
  }
  event.contexts = { trace: traceRecord(span), ...event.contexts };
  event.sdkProcessingMetadata = {
    dynamicSamplingContext: client.hub.tracer.contextOf(span),
    ...event.sdkProcessingMetadata,
  };
  const name = span.root.getStaticSpanJSON().description;
  if (name && !event.transaction && event.type === "transaction") {
    event.transaction = name;
  }
};

/** Pass the event through the processors in order. Null drops it. */
export const runProcessors = (
  processors: EventProcessor[],
  event: SentryEvent,
  hint: EventHint,
  onDrop?: (reason: string) => void
): Eventually<MaybeEvent> => {
  const [processor, ...rest] = processors;
  if (!processor) {
    return event;
  }
  let failed = false;
  const next = (result: MaybeEvent): Eventually<MaybeEvent> => {
    if (!result) {
      if (!failed) {
        onDrop?.("event_processor");
      }
      return null;
    }
    return runProcessors(rest, result, hint, onDrop);
  };
  const result = guarded<MaybeEvent>(
    () => processor({ ...event }, hint),
    () => {
      failed = true;
      onDrop?.("callback_error");
      return null;
    }
  );
  return chain(result, next);
};

const normalizeEvent = (
  event: SentryEvent,
  depth: number,
  breadth: number
): SentryEvent => {
  const clean = <Item extends object>(item: Item, levels = depth): Item =>
    // SAFETY: Normalizing keeps the members and only shortens their values.
    normalizeRecord(inspectRecord(item), levels, breadth) as Item;
  const result = { ...event };
  if (event.breadcrumbs) {
    result.breadcrumbs = event.breadcrumbs.map((breadcrumb) => {
      const data: Loose | undefined = breadcrumb.data && clean(breadcrumb.data);
      return data ? { ...breadcrumb, data } : { ...breadcrumb };
    });
  }
  if (event.user) {
    result.user = clean(event.user);
  }
  if (event.extra) {
    result.extra = clean(event.extra);
  }
  if (event.contexts) {
    const { flags, trace } = event.contexts;
    result.contexts = clean(event.contexts);
    if (trace) {
      result.contexts.trace = trace.data
        ? { ...trace, data: clean(trace.data) }
        : trace;
    }
    if (flags) {
      result.contexts.flags = clean(flags, 3);
    }
  }
  if (event.spans) {
    result.spans = event.spans.map((span) => ({
      ...span,
      data: clean(span.data),
    }));
  }
  return result;
};

/** Say how the outermost error of the event was caught. */
const applyMechanism = (event: SentryEvent, given: Partial<Mechanism>) => {
  const values = event.exception?.values;
  const captured =
    values?.find(({ mechanism }) => mechanism?.exception_id === 0) ??
    values?.[0];
  if (!captured) {
    return;
  }
  const { data } = captured.mechanism ?? {};
  const mechanism: Mechanism = {
    handled: true,
    type: "generic",
    ...captured.mechanism,
    ...given,
  };
  if (data && given.data) {
    mechanism.data = { ...data, ...given.data };
  }
  captured.mechanism = mechanism;
};

const withDefaults = (
  event: SentryEvent,
  hint: EventHint,
  { dist, environment, release }: ReturnType<Client["getOptions"]>
) => {
  const prepared: SentryEvent = {
    ...event,
    environment: event.environment || environment || "production",
    event_id: event.event_id || hint.event_id || hexId(),
    timestamp: event.timestamp || Date.now() / 1000,
  };
  if (!prepared.release && release) {
    prepared.release = release;
  }
  if (!prepared.dist && dist) {
    prepared.dist = dist;
  }
  return prepared;
};

/** Add everything the scopes, options and processors know about an event. */
export const prepareEvent = (
  client: Client,
  event: SentryEvent,
  hint: EventHint,
  scope: Scope,
  isolation: Scope
): Eventually<MaybeEvent> => {
  const options = client.getOptions();
  const { normalizeDepth = 3, normalizeMaxBreadth = 1000 } = options;
  const prepared = withDefaults(event, hint, options);
  shortenValues(prepared, options.maxValueLength);
  const integrations =
    hint.integrations ?? options.integrations.map(({ name }) => name);
  if (integrations.length > 0) {
    prepared.sdk = {
      ...prepared.sdk,
      integrations: [...(prepared.sdk?.integrations ?? []), ...integrations],
    };
  }
  client.emit("applyFrameMetadata", event);
  if (event.type === undefined) {
    addDebugIds(prepared, options.stackParser);
  }
  const final = hint.captureContext
    ? scope.clone().update(hint.captureContext)
    : scope;
  if (hint.mechanism) {
    applyMechanism(prepared, hint.mechanism);
  }
  const scoped = applyScopes(prepared, client, hint, final, isolation);
  applySpan(prepared, client, final);
  client.hub.tracer.applyEscaped(
    prepared,
    inspect(hint.originalException),
    final
  );
  const processed: Eventually<MaybeEvent> = hint.data?.__sentry__
    ? prepared
    : runProcessors(
        [...client.getEventProcessors(), ...scoped],
        prepared,
        hint,
        (reason) => client.recordLoss(reason, event)
      );
  return chain(processed, (result) => {
    if (result) {
      collectImages(result);
    }
    return result && normalizeDepth > 0
      ? normalizeEvent(result, normalizeDepth, normalizeMaxBreadth)
      : result;
  });
};
