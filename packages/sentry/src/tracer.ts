import { cleanAddresses } from "./addresses.js";
import type { Client } from "./client.js";
import { hexId, toSeconds } from "./clock.js";
import type { TimeInput } from "./clock.js";
import { isPrimitive } from "./detail.js";
import type { Detail } from "./detail.js";
import { orgIdFromHost } from "./dsn.js";
import type {
  Attributes,
  SamplingContext,
  SentryEvent,
  TraceRecord,
} from "./events.js";
import type { Hub } from "./hub.js";
import { names, nameSource } from "./names.js";
import { tracingEnabled } from "./options.js";
import { QuietSpan } from "./quiet-span.js";
import type { Span, SpanInit, SpanLink } from "./quiet-span.js";
import { isIgnoredSpan, sampleSpan } from "./sampling.js";
import type { Decision } from "./sampling.js";
import type { Scope } from "./scope.js";
import { observe } from "./settle.js";
import { sendStandalone } from "./span-stream.js";
import { RecordedSpan, spanDescendants, traceRecord } from "./span.js";
import {
  continuePropagation,
  readBaggage,
  sampleRateOf,
  traceHeader,
  traceparent,
  writeBaggage,
} from "./trace.js";

export interface SpanOptions {
  name: string;
  op?: string;
  attributes?: Attributes;
  links?: SpanLink[];
  startTime?: TimeInput | undefined;
  scope?: Scope;
  /** Null starts a new root span. */
  parentSpan?: Span | null;
  onlyIfParent?: boolean;
  forceTransaction?: boolean;
  experimental?: { standalone?: boolean };
}
/** What a beforeSampling hook may change. */
export interface SamplingDraft {
  spanName: string;
  spanAttributes: Attributes;
  parentSampled?: boolean | undefined;
  parentSampleRate?: number | undefined;
}
export interface TraceData {
  "sentry-trace"?: string;
  baggage?: string | undefined;
  traceparent?: string;
}

const maxChildSpans = 1000;

const toInit = (options: SpanOptions): SpanInit => {
  const { attributes, experimental, links, name, op, startTime } = options;
  return {
    attributes: op ? { [names.op]: op, ...attributes } : attributes,
    links,
    name,
    standalone: experimental?.standalone,
    startTimestamp: startTime ? toSeconds(startTime) : undefined,
  };
};

export const orgIdOf = (client: Client) => {
  const { orgId } = client.getOptions();
  return orgId ? String(orgId) : orgIdFromHost(client.getDsn()?.host);
};

/** The sampling context that a client gives to every trace it starts. */
export const clientContext = (
  traceId: string,
  client: Client
): SamplingContext => {
  const { environment, release } = client.getOptions();
  // The baggage header lists the values in this order.
  const context: SamplingContext = Object.fromEntries([
    ["environment", environment || "production"],
    ["release", release],
    ["public_key", client.getDsn()?.publicKey],
    ["trace_id", traceId],
    ["org_id", orgIdOf(client)],
  ]);
  client.emit("createDsc", context);
  return context;
};
export const scopeContext = (client: Client, scope: Scope) => {
  const { dsc, traceId } = scope.getPropagationContext();
  return dsc ?? clientContext(traceId, client);
};
export const scopeTraceRecord = (scope: Scope): TraceRecord => {
  const { parentSpanId, propagationSpanId, traceId } =
    scope.getPropagationContext();
  const record: TraceRecord = {
    span_id: propagationSpanId || hexId().slice(16),
    trace_id: traceId,
  };
  if (parentSpanId) {
    record.parent_span_id = parentSpanId;
  }
  return record;
};

const isIgnored = (client: Client, init: SpanInit, op: string | undefined) => {
  const { ignoreSpans, traceLifecycle } = client.getOptions();
  return (
    traceLifecycle === "stream" &&
    isIgnoredSpan(
      {
        attributes: init.attributes,
        description: init.name,
        op: op ?? String(init.attributes?.[names.op] ?? ""),
      },
      ignoreSpans
    )
  );
};
const adopt = (parent: Span, child: Span) => {
  child.root = parent.root;
  child.setAttribute(nameSource, undefined);
  if (parent.sampled && (parent.isRecording() || parent.root.isRecording())) {
    parent.children.add(child);
  }
};

/** Create, connect and finish the spans of one hub. */
export class Tracer {
  readonly #hub: Hub;
  // An error that leaves a span belongs to it, even when it is captured later.
  readonly #escaped = new WeakMap<object, TraceRecord>();
  constructor(hub: Hub) {
    this.#hub = hub;
  }
  get #client() {
    return this.#hub.client;
  }
  get enabled() {
    return tracingEnabled(this.#client?.getOptions());
  }

  start<Result>(options: SpanOptions, run: (span: Span) => Result): Result {
    this.#client?.ensureStreaming();
    return this.#run(options, true, run);
  }
  startManual<Result>(
    options: SpanOptions,
    run: (span: Span, finish: () => void) => Result
  ): Result {
    this.#client?.ensureStreaming();
    return this.#run(options, false, (span) => run(span, () => span.end()));
  }
  startInactive(options: SpanOptions): Span {
    this.#client?.ensureStreaming();
    const create = () => this.#open(options, this.#hub.scope);
    if (options.scope) {
      return this.#hub.withScopeOf(options.scope, create);
    }
    return options.parentSpan === undefined
      ? create()
      : this.withActive(options.parentSpan, create);
  }

  /** Run code with a span active. Null leaves no span active. */
  withActive<Result>(
    span: Span | null | undefined,
    run: (scope: Scope) => Result
  ): Result {
    return this.#hub.withScope((scope) => {
      scope.span = span ?? undefined;
      return run(scope);
    });
  }

  #run<Result>(
    options: SpanOptions,
    finish: boolean,
    run: (span: Span) => Result
  ): Result {
    const inScope = <Out>(task: () => Out) =>
      options.scope
        ? this.#hub.withScopeOf(options.scope.clone(), task)
        : this.#hub.withScope(task);
    const inParent = <Out>(task: () => Out) =>
      options.parentSpan === undefined
        ? task()
        : this.withActive(options.parentSpan, task);
    return inScope(() =>
      inParent(() => {
        const parent = this.#parentOf(
          options,
          options.scope ?? this.#hub.scope
        );
        const span = this.#open(options, this.#hub.scope, parent);
        const active = span.dropReason !== "ignored" || !parent;
        const body = () =>
          observe(
            () => run(span),
            (failed, reason) => {
              if (failed) {
                this.#fail(span, reason);
              }
              if (finish) {
                span.end();
              }
            }
          );
        return active ? this.#activate(span, body) : body();
      })
    );
  }
  #activate<Result>(span: Span, run: () => Result) {
    return this.withActive(span, (scope) => {
      if (span.scope) {
        scope.setPropagationContext(span.scope.getPropagationContext());
      }
      this.#remember(span, scope);
      return run();
    });
  }
  #fail(span: Span, reason: Detail) {
    if (!isPrimitive(reason) && span.sampled && !this.#escaped.has(reason)) {
      this.#escaped.set(reason, traceRecord(span));
    }
    if (span.isRecording() && span.getStaticSpanJSON().status === "ok") {
      span.setStatus({ code: 2, message: "internal_error" });
    }
  }
  /** Connect an event to the span that its error left, within the same trace. */
  applyEscaped(event: SentryEvent, thrown: Detail, scope: Scope) {
    const record = isPrimitive(thrown) ? undefined : this.#escaped.get(thrown);
    const trace = event.contexts?.trace;
    const traceId = trace?.trace_id ?? scope.getPropagationContext().traceId;
    if (record?.trace_id === traceId) {
      event.contexts = { ...event.contexts, trace: { ...trace, ...record } };
    }
  }

  #parentOf(options: SpanOptions, scope: Scope) {
    if (options.parentSpan !== undefined) {
      return options.parentSpan ?? undefined;
    }
    const { span } = scope;
    return this.#client?.getOptions().parentSpanIsAlwaysRootSpan
      ? span?.root
      : span;
  }
  #remember(span: Span, scope: Scope) {
    span.scope = scope;
    span.isolationScope = this.#hub.isolationScope;
  }
  /** Make a span that records nothing but stays part of the trace. */
  quiet(scope: Scope, parent?: Span, reason?: QuietSpan["dropReason"]) {
    const { traceId } = parent?.spanContext() ?? scope.getPropagationContext();
    const span = new QuietSpan({ traceId }, reason);
    this.#remember(span, scope);
    return span;
  }

  #open(
    options: SpanOptions,
    current: Scope,
    given = this.#parentOf(options, options.scope ?? current)
  ): Span {
    const client = this.#client;
    if (options.onlyIfParent && !given) {
      client?.recordDroppedEvent("no_parent_span", "span");
      return this.quiet(current);
    }
    const place = { parentSpan: given, scope: current };
    client?.emit("prepareSpanScope", place);
    const { parentSpan, scope } = place;
    const child = options.forceTransaction ? undefined : parentSpan;
    const init = toInit(options);
    if (!client || !this.enabled || isIgnored(client, init, options.op)) {
      const reason = client && this.enabled ? "ignored" : undefined;
      if (reason && !scope.tracingSuppressed) {
        client?.recordDroppedEvent("ignored", "span");
      }
      const span = this.quiet(scope, parentSpan, reason);
      if (child) {
        adopt(child, span);
      }
      return span;
    }
    if (child) {
      return this.#openChild(client, child, scope, init);
    }
    return this.#openSegment(client, scope, init, parentSpan);
  }
  #openSegment(
    client: Client,
    scope: Scope,
    init: SpanInit,
    parentSpan: Span | undefined
  ) {
    if (parentSpan) {
      // A forced transaction continues the trace of the span around it.
      const context = this.contextOf(parentSpan);
      const { spanId, traceId } = parentSpan.spanContext();
      const span = this.#openRoot(client, scope, parentSpan.sampled, {
        parentSpanId: spanId,
        traceId,
        ...init,
      });
      span.frozenContext = context;
      return span;
    }
    const { dsc, parentSpanId, sampled, sampleRand, traceId } =
      scope.getPropagationContext();
    const span = this.#openRoot(client, scope, sampled, {
      parentSpanId,
      traceId,
      ...init,
    });
    if (dsc) {
      span.frozenContext =
        Object.keys(dsc).length > 0 ? dsc : { sample_rand: String(sampleRand) };
    }
    return span;
  }
  #openChild(client: Client, parent: Span, scope: Scope, init: SpanInit) {
    const { spanId, traceId } = parent.spanContext();
    const suppressed = scope.tracingSuppressed;
    const span =
      parent.sampled && !suppressed
        ? new RecordedSpan(this.#hub, {
            ...init,
            parentSpanId: spanId,
            sampled: true,
            traceId,
          })
        : new QuietSpan({ traceId });
    adopt(parent, span);
    this.#remember(span, scope);
    if (client.streaming && !span.sampled) {
      if (parent.dropReason) {
        span.dropReason = parent.dropReason;
        client.recordDroppedEvent(parent.dropReason, "span");
      } else if (!suppressed) {
        span.dropReason = "sample_rate";
        client.recordDroppedEvent("sample_rate", "span");
      }
    }
    client.emit("spanStart", span);
    return span;
  }
  #openRoot(
    client: Client,
    scope: Scope,
    parentSampled: boolean | undefined,
    init: SpanInit
  ) {
    const draft: SamplingDraft = {
      parentSampled,
      spanAttributes: { ...init.attributes },
      spanName: init.name ?? "",
    };
    client.emit("beforeSampling", draft, { decision: false });
    const { dsc, sampleRand } = scope.getPropagationContext();
    const suppressed = scope.tracingSuppressed;
    const decision: Decision = suppressed
      ? { sampled: false }
      : sampleSpan(
          client.getOptions(),
          {
            attributes: draft.spanAttributes,
            name: init.name ?? "",
            normalizedRequest:
              this.#hub.isolationScope.getScopeData().sdkProcessingMetadata
                .normalizedRequest,
            parentSampleRate: sampleRateOf(dsc?.sample_rate),
            parentSampled: draft.parentSampled ?? parentSampled,
          },
          sampleRand
        );
    const span = new RecordedSpan(this.#hub, {
      ...init,
      attributes: {
        [nameSource]: "custom",
        [names.sampleRate]: decision.rate,
        ...draft.spanAttributes,
      },
      sampled: decision.sampled,
    });
    if (!decision.sampled && !suppressed) {
      client.recordDroppedEvent(
        decision.dropReason ?? "sample_rate",
        client.streaming ? "span" : "transaction"
      );
    }
    this.#remember(span, scope);
    client.emit("spanStart", span);
    return span;
  }

  /** Report a span that just ended. */
  finish(span: RecordedSpan) {
    // The page can keep a span and end it when nothing listens any more.
    if (this.#hub.signal.aborted) {
      return;
    }
    const client = this.#client;
    client?.emit("spanEnd", span);
    if (span.standalone) {
      if (span.sampled && client) {
        sendStandalone(span, client);
      } else {
        client?.recordDroppedEvent("sample_rate", "span");
      }
      return;
    }
    client?.emit("afterSpanEnd", span);
    if (span.root !== span) {
      return;
    }
    if (client?.streaming) {
      client.emit("afterSegmentSpanEnd", span);
      return;
    }
    const event = this.#transaction(span);
    if (event) {
      (span.scope ?? this.#hub.scope).captureEvent(event);
    }
  }
  #transaction(span: RecordedSpan): SentryEvent | undefined {
    const json = span.getStaticSpanJSON();
    if (!span.sampled || !json.start_timestamp || !json.timestamp) {
      return;
    }
    const finished = spanDescendants(span)
      .filter((item) => item !== span && !item.standalone)
      .map((item) => item.getStaticSpanJSON())
      .filter((item) => item.start_timestamp && item.timestamp);
    const {
      [nameSource]: source,
      [names.customName]: _custom,
      ...data
    } = json.data;
    for (const child of finished) {
      Reflect.deleteProperty(child.data, names.customName);
    }
    const spans =
      finished.length > maxChildSpans
        ? finished
            .toSorted(
              (first, second) => first.start_timestamp - second.start_timestamp
            )
            .slice(0, maxChildSpans)
        : finished;
    const event: SentryEvent = {
      contexts: {
        trace: {
          data: source === undefined ? data : { ...data, [nameSource]: source },
          links: json.links,
          op: json.op,
          origin: json.origin,
          parent_span_id: json.parent_span_id,
          span_id: json.span_id,
          status: json.status,
          trace_id: json.trace_id,
        },
      },
      request:
        span.scope?.getScopeData().sdkProcessingMetadata.normalizedRequest,
      sdkProcessingMetadata: {
        capturedSpanIsolationScope: span.isolationScope,
        capturedSpanScope: span.scope,
        dynamicSamplingContext: this.contextOf(span),
        hasGenAiSpans: spans.some(({ op }) => op?.startsWith("gen_ai.")),
      },
      spans,
      start_timestamp: json.start_timestamp,
      timestamp: json.timestamp,
      transaction: json.description || "<unlabeled transaction>",
      type: "transaction",
    };
    if (source) {
      event.transaction_info = { source: String(source) };
    }
    if (Object.keys(json.measurements ?? {}).length > 0) {
      event.measurements = json.measurements;
    }
    return event;
  }

  /** The sampling context that a span passes to other services. */
  contextOf(span: Span): SamplingContext {
    const client = this.#client;
    if (!client) {
      return {};
    }
    const { root } = span;
    const json = root.getStaticSpanJSON();
    const rate =
      json.data[names.sampleRate] ?? json.data[names.previousSampleRate];
    const withRate = (context: SamplingContext) => {
      if (rate !== undefined && isPrimitive(rate)) {
        context.sample_rate = String(rate);
      }
      return context;
    };
    if (root.frozenContext) {
      return withRate(root.frozenContext);
    }
    const quiet = !(root instanceof RecordedSpan);
    const ignored = root.dropReason === "ignored";
    if (quiet && root.scope && (!this.enabled || ignored)) {
      const context = { ...scopeContext(client, root.scope) };
      return withRate(ignored ? { ...context, sampled: "false" } : context);
    }
    const context = clientContext(span.spanContext().traceId, client);
    if (json.data[nameSource] !== "url" && json.description) {
      // Other services receive this name in a request header.
      context.transaction = cleanAddresses(
        json.description,
        client.getDataCollectionOptions().urlQueryParams
      );
    }
    if (this.enabled) {
      context.sampled = String(root.sampled);
      context.sample_rand = root.scope
        ?.getPropagationContext()
        .sampleRand.toString();
    }
    withRate(context);
    client.emit("createDsc", context, root);
    return context;
  }

  /** Continue a trace from request headers or meta tags. */
  continueTrace<Result>(
    headers: { sentryTrace?: string; baggage?: string | string[] | null },
    run: () => Result
  ): Result {
    const incoming = readBaggage(headers.baggage)?.org_id;
    const client = this.#client;
    const own = client && orgIdOf(client);
    const strict = client?.getOptions().strictTraceContinuation;
    const differs = Boolean(incoming && own && incoming !== own);
    if (client && (differs || (strict && Boolean(incoming) !== Boolean(own)))) {
      return this.startNewTrace(run);
    }
    return this.#hub.withScope((scope) => {
      scope.setPropagationContext(
        continuePropagation(headers.sentryTrace, headers.baggage)
      );
      return this.withActive(null, run);
    });
  }
  startNewTrace<Result>(run: () => Result): Result {
    return this.withActive(null, () =>
      this.#hub.withScope((scope) => {
        scope.setPropagationContext({
          sampleRand: Math.random(),
          traceId: hexId(),
        });
        return run();
      })
    );
  }

  /** Values for the headers or meta tags that continue this trace elsewhere. */
  traceData(
    options: {
      span?: Span | undefined;
      scope?: Scope;
      propagateTraceparent?: boolean | undefined;
    } = {}
  ): TraceData {
    const client = this.#client;
    if (!client?.enabled) {
      return {};
    }
    const scope = options.scope ?? this.#hub.scope;
    const span = options.span ?? this.#hub.scope.span;
    // Without tracing, a span only stands in for the scope's trace.
    const source =
      span && (span instanceof RecordedSpan || this.enabled) ? span : undefined;
    const { propagationSpanId, sampled, traceId } =
      scope.getPropagationContext();
    const ids = source
      ? ([
          source.spanContext().traceId,
          source.spanContext().spanId,
          source.sampled,
        ] as const)
      : ([traceId, propagationSpanId, sampled] as const);
    // Pages copy these into headers in the order they come.
    const data: TraceData = { "sentry-trace": traceHeader(...ids) };
    const context = span ? this.contextOf(span) : scopeContext(client, scope);
    data.baggage = writeBaggage(context);
    if (options.propagateTraceparent) {
      data.traceparent = traceparent(...ids);
    }
    return data;
  }
}
