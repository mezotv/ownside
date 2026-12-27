import { cleanEnvelope } from "./addresses.js";
import type { TypedAttributes } from "./attributes.js";
import { beforeSending, takeGenAiSpans } from "./before-send.js";
import { hexId } from "./clock.js";
import { hide, inspect, isPlain, isPrimitive, member } from "./detail.js";
import type { Detail } from "./detail.js";
import { dsnToString, envelopeEndpoint, makeDsn } from "./dsn.js";
import type { DsnParts } from "./dsn.js";
import {
  attachmentItem,
  eventEnvelope,
  reportEnvelope,
  sessionEnvelope,
} from "./envelope.js";
import type { Envelope, Origin } from "./envelope.js";
import type {
  Breadcrumb,
  BreadcrumbHint,
  EventHint,
  EventProcessor,
  MaybeEvent,
  SamplingContext,
  SdkInfo,
  SentryEvent,
  Severity,
} from "./events.js";
import { eventFromException, eventFromMessage } from "./exceptions.js";
import type { FeedbackHint } from "./feedback-api.js";
import type { Hub } from "./hub.js";
import { sdkName, sdkVersion } from "./names.js";
import { isTemplate } from "./normalize.js";
import type { Template } from "./normalize.js";
import { readDataCollection } from "./options.js";
import type { ClientOptions, DataCollection, Integration } from "./options.js";
import { warn } from "./patch.js";
import { prepareEvent } from "./prepare.js";
import type { Span, StreamedSpan } from "./quiet-span.js";
import type { Scope } from "./scope.js";
import { updateSession } from "./session.js";
import type { Session } from "./session.js";
import { guarded, chain, promised } from "./settle.js";
import type { Eventually } from "./settle.js";
import { isStaticCallback, spanStreamingIntegration } from "./span-stream.js";
import { TelemetryBuffer } from "./telemetry.js";
import type { Log, Metric } from "./telemetry.js";
import { sampleRateOf } from "./trace.js";
import type { SamplingDraft, SpanOptions } from "./tracer.js";
import { scopeContext, scopeTraceRecord } from "./tracer.js";
import { TaskBuffer } from "./transport.js";
import type { Transport, TransportResponse } from "./transport.js";
import { isFiltered } from "./urls.js";

export interface NavigationInfo {
  isRedirect?: boolean | undefined;
  url?: string | undefined;
}
/** Moments that an integration can subscribe to with client.on. */
export interface Hooks {
  afterCaptureLog: [Log];
  afterCaptureMetric: [Metric];
  afterEnvelope: [Envelope];
  afterSegmentSpanEnd: [Span];
  afterSendEvent: [SentryEvent, TransportResponse];
  afterSpanEnd: [Span];
  afterStartPageLoadSpan: [Span];
  applyFrameMetadata: [SentryEvent];
  beforeAddBreadcrumb: [Breadcrumb, BreadcrumbHint | undefined];
  beforeCaptureLog: [Log];
  beforeEnvelope: [Envelope];
  beforeIdleSpanEnd: [Span];
  beforeOutgoingRequestBreadcrumb: [Breadcrumb, BreadcrumbHint];
  beforeOutgoingRequestSpan: [Span, BreadcrumbHint];
  beforeSampling: [SamplingDraft, { decision: boolean }];
  /** The final attributes of a span, a log or a metric. */
  beforeSendAttributes: [TypedAttributes];
  beforeSendEvent: [SentryEvent, EventHint];
  beforeSendFeedback: [SentryEvent, FeedbackHint];
  beforeSendSession: [Session];
  beforeStartNavigationSpan: [SpanOptions, NavigationInfo];
  close: [];
  createDsc: [SamplingContext, Span?];
  endPageloadSpan: [];
  flush: [];
  flushLogs: [];
  flushMetrics: [];
  flushTraceSpans: [string];
  idleSpanEnableAutoFinish: [Span];
  openFeedbackWidget: [];
  postprocessEvent: [SentryEvent, EventHint];
  preprocessEvent: [SentryEvent, EventHint];
  preprocessSpan: [StreamedSpan];
  prepareSpanScope: [{ parentSpan: Span | undefined; scope: Scope }];
  processMetric: [Metric];
  processSegmentSpan: [StreamedSpan];
  processSpan: [StreamedSpan];
  replayEnd: [{ sessionId: string | undefined; reason: string }];
  replayStart: [{ sessionId: string; recordingMode: "session" | "buffer" }];
  spanEnd: [Span];
  spanStart: [Span];
  startNavigationSpan: [SpanOptions, NavigationInfo];
  startPageLoadSpan: [
    SpanOptions,
    { sentryTrace?: string | undefined; baggage?: string | undefined }?,
  ];
  startUIProfiler: [];
  stopUIProfiler: [];
}
type HookSets = { [Name in keyof Hooks]?: Set<(...args: Hooks[Name]) => void> };

const categoryOf = (type: SentryEvent["type"]) =>
  type === "replay_event" ? "replay" : (type ?? "error");
const processingLimit = 64;

/** Remember that an error was reported. A rethrown error must not count twice. */
const seenBefore = (thrown: Detail) => {
  if (member(thrown, "__sentry_captured__")) {
    return true;
  }
  if (!isPrimitive(thrown)) {
    hide(thrown, "__sentry_captured__", true);
  }
  return false;
};

/** Prepare and send events for one project. */
export class Client {
  readonly hub: Hub;
  readonly #options: ClientOptions;
  readonly #collection: DataCollection;
  readonly #dsn: DsnParts | undefined;
  readonly #transport: Transport | undefined;
  readonly #hooks: HookSets = {};
  readonly #integrations: Record<string, Integration> = {};
  readonly #refused = new Set<string>();
  readonly #processors: EventProcessor[] = [];
  readonly #processing: TaskBuffer;
  readonly #losses = new Map<string, number>();
  /** Set when WebVitals observes a pageload. Sampling still belongs to tracing. */
  hasVitalPageLoad = false;
  readonly logs: TelemetryBuffer<"log">;
  readonly metrics: TelemetryBuffer<"trace_metric">;

  constructor(input: ClientOptions, hub: Hub) {
    this.hub = hub;
    const options: ClientOptions = {
      attachStacktrace: true,
      parentSpanIsAlwaysRootSpan: true,
      release: globalThis.SENTRY_RELEASE?.id,
      sendClientReports: true,
      ...input,
      traceLifecycle: input.traceLifecycle === "static" ? "static" : "stream",
    };
    this.#collection = readDataCollection(options.dataCollection);
    const sdk = this.#describeSdk(options._metadata?.sdk);
    options._metadata = { ...options._metadata, sdk };
    this.#options = options;
    this.#processing = new TaskBuffer(
      options.transportOptions?.bufferSize ?? processingLimit
    );
    if (
      options.beforeSendSpan &&
      isStaticCallback(options.beforeSendSpan) === this.streaming
    ) {
      const advice = this.streaming ? "remove" : "wrap it with";
      warn(
        `Ignoring \`beforeSendSpan\`: ${advice} \`Sentry.withStaticSpan\` to use it with \`traceLifecycle: "${options.traceLifecycle}"\`.`
      );
    }
    this.#dsn = options.dsn ? makeDsn(options.dsn) : undefined;
    if (this.#dsn) {
      this.#transport = options.transport({
        recordDroppedEvent: (reason, category, count) =>
          this.recordDroppedEvent(reason, category, count),
        tunnel: options.tunnel,
        ...options.transportOptions,
        url: envelopeEndpoint(
          this.#dsn,
          options.tunnel,
          `${sdk.name}/${sdk.version}`
        ),
      });
    }
    this.logs = new TelemetryBuffer(this, "log");
    this.metrics = new TelemetryBuffer(this, "trace_metric");
    this.#watchPage();
  }
  #describeSdk(given: SdkInfo | undefined): SdkInfo {
    const base: SdkInfo = given?.name
      ? { ...given }
      : {
          ...given,
          name: sdkName,
          packages: [{ name: "cdn:@sentry/browser", version: sdkVersion }],
          version: sdkVersion,
        };
    return {
      ...base,
      settings: {
        infer_ip: this.#collection.userInfo ? "auto" : "never",
        ...base.settings,
      },
    };
  }
  #watchPage() {
    if ("document" in globalThis) {
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "hidden") {
            this.#reportLosses();
            queueMicrotask(() => {
              void this.flush();
            });
          }
        },
        { signal: this.hub.signal }
      );
    }
    if (this.#collection.userInfo) {
      this.on("beforeSendSession", (session) => {
        session.ipAddress ??= "{{auto}}";
      });
    }
    if (isFiltered("User-Agent", this.#collection.httpHeaders.request)) {
      this.on("beforeSendSession", (session) => {
        delete session.userAgent;
      });
    }
  }

  get streaming() {
    return this.#options.traceLifecycle === "stream";
  }
  get enabled() {
    return this.#options.enabled !== false && this.#transport !== undefined;
  }
  /** Connection details for envelope headers. */
  get origin(): Origin {
    return {
      dsn: this.#dsn,
      sdk: this.#options._metadata?.sdk,
      tunnel: this.#options.tunnel,
    };
  }
  getDsn() {
    return this.#dsn;
  }
  getOptions() {
    return this.#options;
  }
  getDataCollectionOptions() {
    return this.#collection;
  }
  getSdkMetadata() {
    return this.#options._metadata;
  }
  getTransport() {
    return this.#transport;
  }
  getEventProcessors() {
    return this.#processors;
  }
  addEventProcessor(processor: EventProcessor) {
    this.#processors.push(processor);
  }

  on<Name extends keyof Hooks>(
    name: Name,
    listener: (...args: Hooks[Name]) => void
  ) {
    const set: Set<(...args: Hooks[Name]) => void> =
      this.#hooks[name] ?? new Set();
    // SAFETY: The set was created for this name, so the callback types agree.
    this.#hooks[name] = set as HookSets[Name];
    const entry = (...args: Hooks[Name]) => listener(...args);
    set.add(entry);
    return () => {
      set.delete(entry);
    };
  }
  emit<Name extends keyof Hooks>(name: Name, ...args: Hooks[Name]) {
    for (const listener of this.#hooks[name] ?? []) {
      listener(...args);
    }
  }

  init() {
    if (!this.enabled) {
      return;
    }
    const { integrations } = this.#options;
    for (const integration of integrations) {
      integration.beforeSetup?.(this);
    }
    for (const integration of integrations) {
      this.#install(integration);
    }
    for (const integration of integrations) {
      integration.afterAllSetup?.(this);
    }
  }
  #install(integration: Integration) {
    const { name } = integration;
    if (this.#integrations[name]) {
      return;
    }
    this.#integrations[name] = integration;
    this.hub.topics.once(`setupOnce:${name}`, () => integration.setupOnce?.());
    integration.setup?.(this);
    if (integration.preprocessEvent) {
      this.on("preprocessEvent", (event, hint) =>
        integration.preprocessEvent?.(event, hint, this)
      );
    }
    if (integration.processEvent) {
      const processor: EventProcessor = (event, hint) =>
        integration.processEvent?.(event, hint, this) ?? null;
      processor.id = name;
      this.addEventProcessor(processor);
    }
    if (integration.processSpan) {
      this.on("processSpan", (span) => integration.processSpan?.(span, this));
    }
    if (integration.processSegmentSpan) {
      this.on("processSegmentSpan", (span) =>
        integration.processSegmentSpan?.(span, this)
      );
    }
  }
  /** Never install the integration with this name, also when the page adds it later. */
  refuseIntegration(name: string) {
    this.#refused.add(name);
  }
  addIntegration(integration: Integration) {
    if (
      !this.#integrations[integration.name] &&
      !this.#refused.has(integration.name)
    ) {
      integration.beforeSetup?.(this);
      this.#install(integration);
      integration.afterAllSetup?.(this);
    }
  }
  getIntegrationByName(name: string): Integration | undefined {
    return this.#integrations[name];
  }
  getIntegrationNames() {
    return Object.keys(this.#integrations);
  }
  /** Streamed spans need a buffer, which only pages that trace should carry. */
  ensureStreaming() {
    if (this.streaming) {
      this.addIntegration(spanStreamingIntegration());
    }
  }

  eventFromException(thrown: Detail, hint?: EventHint) {
    return eventFromException(this.#options, thrown, hint);
  }
  eventFromMessage(
    message: string | Template,
    level?: Severity,
    hint?: EventHint
  ) {
    return eventFromMessage(this.#options, message, level, hint);
  }
  captureException<Thrown>(exception: Thrown, hint?: EventHint, scope?: Scope) {
    const thrown = inspect(exception);
    const event_id = hint?.event_id ?? hexId();
    if (!seenBefore(thrown)) {
      const full: EventHint = { ...hint, event_id };
      this.#process("error", () =>
        this.#capture(this.eventFromException(thrown, full), full, scope)
      );
    }
    return event_id;
  }
  captureMessage(
    message: string | Template,
    level?: Severity,
    hint?: EventHint,
    scope?: Scope
  ) {
    const event_id = hint?.event_id ?? hexId();
    const full: EventHint = { ...hint, event_id };
    const thrown = inspect(message);
    const plain = isPrimitive(thrown) || isTemplate(thrown);
    this.#process(plain ? "unknown" : "error", () =>
      this.#capture(
        plain
          ? this.eventFromMessage(message, level, full)
          : this.eventFromException(thrown, full),
        full,
        scope
      )
    );
    return event_id;
  }
  captureEvent(event: SentryEvent, hint: EventHint = {}, scope?: Scope) {
    const event_id = hint.event_id ?? hexId();
    const thrown = inspect(hint.originalException);
    if (thrown && seenBefore(thrown)) {
      return event_id;
    }
    const metadata = event.sdkProcessingMetadata;
    this.#process(categoryOf(event.type), () =>
      this.#capture(
        event,
        { ...hint, event_id },
        metadata?.capturedSpanScope ?? scope,
        metadata?.capturedSpanIsolationScope
      )
    );
    return event_id;
  }

  #process(category: string, run: () => Eventually<void>) {
    if (this.#processing.full) {
      this.recordDroppedEvent("queue_overflow", category);
      return;
    }
    const waiting = promised(run());
    if (waiting) {
      this.#processing.add(waiting);
    }
  }
  #capture(
    event: SentryEvent,
    hint: EventHint,
    scope = this.hub.scope,
    isolation = this.hub.isolationScope
  ): Eventually<void> {
    const fail = (error: Detail) => {
      if (hint.data?.__sentry__) {
        return;
      }
      // A failure in this pipeline is reported as an event of its own.
      this.captureException(error, {
        data: { __sentry__: true },
        mechanism: { handled: false, type: "internal" },
        originalException: error,
      });
    };
    return guarded(() => this.#deliver(event, hint, scope, isolation), fail);
  }
  #deliver(
    event: SentryEvent,
    hint: EventHint,
    scope: Scope,
    isolation: Scope
  ): Eventually<void> {
    return chain(this.prepare(event, hint, scope, isolation), (prepared) => {
      if (!prepared) {
        return;
      }
      if (hint.data?.__sentry__) {
        this.#finish(prepared, event, hint, scope, isolation);
        return;
      }
      let reason = "before_send";
      const result = beforeSending(this, prepared, hint, () => {
        reason = "callback_error";
      });
      return chain(result, (final) => {
        if (final !== null && !isPlain(inspect(final))) {
          // The page's callback returned something that is not an event.
          return;
        }
        if (final) {
          this.#finish(final, event, hint, scope, isolation);
        } else {
          this.recordLoss(reason, event);
        }
      });
    });
  }
  /** Add scopes, integrations and trace ids. Null means a processor dropped it. */
  prepare(
    event: SentryEvent,
    hint: EventHint,
    scope: Scope,
    isolation: Scope
  ): Eventually<MaybeEvent> {
    event.platform ||= "javascript";
    const integrations = this.getIntegrationNames();
    if (!hint.integrations && integrations.length > 0) {
      hint.integrations = integrations;
    }
    this.emit("preprocessEvent", event, hint);
    if (!event.type) {
      isolation.setLastEventId(event.event_id || hint.event_id);
    }
    return chain(
      prepareEvent(this, event, hint, scope, isolation),
      (prepared) => {
        if (prepared) {
          this.emit("postprocessEvent", prepared, hint);
          prepared.contexts = {
            trace: { ...prepared.contexts?.trace, ...scopeTraceRecord(scope) },
            ...prepared.contexts,
          };
          prepared.sdkProcessingMetadata = {
            dynamicSamplingContext: scopeContext(this, scope),
            ...prepared.sdkProcessingMetadata,
          };
        }
        return prepared;
      }
    );
  }
  #finish(
    event: SentryEvent,
    original: SentryEvent,
    hint: EventHint,
    scope: Scope,
    isolation: Scope
  ) {
    if (event.type === undefined) {
      const session = scope.getSession() ?? isolation.getSession();
      if (session) {
        this.#updateSession(session, event);
      }
      const rate = sampleRateOf(this.#options.sampleRate);
      if (rate !== undefined && Math.random() > rate) {
        this.recordDroppedEvent("sample_rate", "error");
        return;
      }
    }
    if (event.type === "transaction") {
      const before =
        event.sdkProcessingMetadata?.spanCountBeforeProcessing ?? 0;
      const dropped = before - (event.spans?.length ?? 0);
      if (dropped > 0) {
        this.recordDroppedEvent("before_send", "span", dropped);
      }
      if (
        event.transaction_info &&
        event.transaction !== original.transaction
      ) {
        event.transaction_info = {
          ...event.transaction_info,
          source: "custom",
        };
      }
    }
    this.sendEvent(event, hint);
  }
  #updateSession(session: Session, event: SentryEvent) {
    const values = event.exception?.values;
    const unhandled = values
      ? values.some(({ mechanism }) => mechanism?.handled === false)
      : event.level === "fatal";
    if (session.status === "ok" && (session.errors === 0 || unhandled)) {
      updateSession(session, {
        errors: session.errors || Number(values !== undefined || unhandled),
        status: unhandled ? "unhandled" : session.status,
      });
      this.captureSession(session);
    }
  }

  sendEvent(event: SentryEvent, hint: EventHint = {}) {
    this.emit("beforeSendEvent", event, hint);
    const spans = takeGenAiSpans(event, this);
    const [headers, items] = eventEnvelope(event, this.origin);
    const envelope: Envelope = [
      headers,
      [
        ...items,
        ...(hint.attachments ?? []).map(attachmentItem),
        ...(spans ? [spans] : []),
      ],
    ];
    void this.#sendAndReport(envelope, event);
  }
  async #sendAndReport(envelope: Envelope, event: SentryEvent) {
    const response = await this.sendEnvelope(envelope);
    this.emit("afterSendEvent", event, response);
  }
  captureSession(session: Session) {
    this.sendSession(session);
    updateSession(session, { init: false });
  }
  sendSession(session: Session) {
    const { environment = "production", release } = this.#options;
    const version = session.release || release;
    if (!version) {
      return;
    }
    session.release = version;
    session.environment ||= environment;
    this.emit("beforeSendSession", session);
    void this.sendEnvelope(sessionEnvelope(session, this.origin));
  }
  async sendEnvelope(envelope: Envelope): Promise<TransportResponse> {
    this.emit("beforeEnvelope", envelope);
    if (!this.enabled || !this.#transport) {
      return {};
    }
    try {
      const response = await this.#transport.send(
        cleanEnvelope(envelope, this)
      );
      this.emit("afterEnvelope", envelope);
      return response;
    } catch {
      // The transport already counted the loss.
      return {};
    }
  }

  recordDroppedEvent(reason: string, category: string, count = 1) {
    if (this.#options.sendClientReports) {
      const key = `${reason}:${category}`;
      this.#losses.set(key, (this.#losses.get(key) ?? 0) + count);
    }
  }
  /** Count a dropped event and, for a transaction, its spans. */
  recordLoss(reason: string, event: SentryEvent) {
    this.recordDroppedEvent(reason, categoryOf(event.type));
    if (event.type === "transaction") {
      this.recordDroppedEvent(reason, "span", 1 + (event.spans?.length ?? 0));
    }
  }
  #reportLosses() {
    if (!this.#options.sendClientReports || this.#losses.size === 0) {
      return;
    }
    const events = [...this.#losses].map(([key, quantity]) => {
      const [reason = "", category = ""] = key.split(":");
      return { category, quantity, reason };
    });
    this.#losses.clear();
    if (this.#dsn) {
      const dsn = this.#options.tunnel ? dsnToString(this.#dsn) : undefined;
      void this.sendEnvelope(reportEnvelope(events, dsn));
    }
  }

  async flush(timeout?: number) {
    this.emit("flush");
    if (!this.#transport) {
      return true;
    }
    const processed = await this.#processing.drain(timeout);
    const sent = await this.#transport.flush(timeout);
    return processed && sent;
  }
  async close(timeout?: number) {
    const result = await this.flush(timeout);
    this.#end();
    return result;
  }
  /** Stop at once without sending what is still buffered. */
  stop() {
    this.#end();
    this.logs.clear();
    this.metrics.clear();
  }
  #end() {
    this.#options.enabled = false;
    this.emit("close");
    // The replay can belong to an earlier client, but this one sends it.
    if (this.hub.client === this) {
      this.hub.replay?.close();
    }
  }
}
declare global {
  var SENTRY_RELEASE: { id?: string } | undefined;
}
