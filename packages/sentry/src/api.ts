import { isCallable } from "@ownside/core/callable";

import { addBreadcrumb, breadcrumbsIntegration } from "./breadcrumbs.js";
import {
  browserTracingIntegration,
  isBotUserAgent,
  startNavigationSpan,
  startPageLoadSpan,
} from "./browser-tracing.js";
import { captureConsoleIntegration } from "./capture-console.js";
import { Client } from "./client.js";
import type { NavigationInfo } from "./client.js";
import { consoleIntegration, consoleLoggingIntegration } from "./console.js";
import {
  applySourceContextToFrame,
  contextLinesIntegration,
} from "./context-lines.js";
import { objectOf, inspect, isString } from "./detail.js";
import type { Detail, Loose, Primitive } from "./detail.js";
import { elementTimingIntegration } from "./element-timing.js";
import { createUserFeedbackEnvelope } from "./envelope.js";
import type {
  Attributes,
  Breadcrumb,
  BreadcrumbHint,
  CaptureContext,
  EventHint,
  EventProcessor,
  SentryEvent,
  Severity,
  User,
} from "./events.js";
import {
  eventFromException,
  eventFromMessage,
  exceptionFromError,
} from "./exceptions.js";
import { extraErrorDataIntegration } from "./extra-error-data.js";
import { captureFeedback, sendFeedback } from "./feedback-api.js";
import type { FeedbackHint, FeedbackParams } from "./feedback-api.js";
import { feedbackModalIntegration } from "./feedback-dialog.js";
import { feedbackScreenshotIntegration } from "./feedback-screenshot.js";
import { feedbackFrom, feedbackIntegration } from "./feedback-ui.js";
import { fetchStreamPerformanceIntegration } from "./fetch-stream.js";
import { dedupeIntegration, eventFiltersIntegration } from "./filters.js";
import { globalHandlersIntegration } from "./global-handlers.js";
import { graphqlClientIntegration } from "./graphql.js";
import { httpClientIntegration } from "./http-errors.js";
import { createLazyLoader } from "./lazy-load.js";
import { linkedErrorsIntegration } from "./linked-errors.js";
import { addMeasurement } from "./measurement.js";
import { moduleMetadataIntegration } from "./module-metadata.js";
import { names, sdkVersion } from "./names.js";
import { parameterize } from "./normalize.js";
import type { Template } from "./normalize.js";
import type { InitOptions, Integration } from "./options.js";
import {
  functionToStringIntegration,
  httpContextIntegration,
} from "./page-context.js";
import { browserProfilingIntegration } from "./profiling.js";
import type { Span } from "./quiet-span.js";
import { replayCanvasIntegration } from "./replay-canvas.js";
import { replayFrom, replayIntegration } from "./replay.js";
import { showReportDialog } from "./report-dialog.js";
import type { ReportDialogOptions } from "./report-dialog.js";
import { reportingObserverIntegration } from "./reporting-observer.js";
import { rewriteFramesIntegration } from "./rewrite-frames.js";
import { getDefaultIntegrations } from "./runtime.js";
import type { Runtime } from "./runtime.js";
import { Scope } from "./scope.js";
import type { SessionUpdate } from "./session.js";
import {
  browserSessionIntegration,
  captureSession,
  endSession,
  startSession,
} from "./sessions.js";
import {
  spanStreamingIntegration,
  withStaticSpan,
  withStreamedSpan,
} from "./span-stream.js";
import { spanDescendants } from "./span.js";
import {
  chromeStackLineParser,
  defaultStackLineParsers,
  defaultStackParser,
  geckoStackLineParser,
  opera10StackLineParser,
  opera11StackLineParser,
  winjsStackLineParser,
} from "./stack.js";
import { createLogger, createMetrics } from "./telemetry.js";
import type { LogLevel, MetricOptions } from "./telemetry.js";
import { traceHeader, writeBaggage } from "./trace.js";
import type { SpanOptions } from "./tracer.js";
import { createTransport, makeFetchTransport } from "./transport.js";
import { webVitalsIntegration } from "./web-vitals.js";
import { browserApiErrorsIntegration } from "./wrap.js";

const contextKeys = new Set([
  "user",
  "level",
  "extra",
  "contexts",
  "tags",
  "fingerprint",
  "propagationContext",
]);
const isContext = (hint: CaptureContext | EventHint): hint is CaptureContext =>
  isCallable(hint) ||
  hint instanceof Scope ||
  Object.keys(hint).some((key) => contextKeys.has(key));
const toHint = (
  hint: CaptureContext | EventHint | undefined
): EventHint | undefined =>
  hint && isContext(hint) ? { captureContext: hint } : hint;

/** Functions that report errors, messages and what led to them. */
const createCapture = (runtime: Runtime) => {
  const isolation = () => runtime.hub.isolationScope;
  return {
    addBreadcrumb: (breadcrumb: Breadcrumb, hint?: BreadcrumbHint) =>
      addBreadcrumb(runtime.hub, breadcrumb, hint),
    addEventProcessor: (processor: EventProcessor) => {
      isolation().addEventProcessor(processor);
    },
    captureEvent: (event: SentryEvent, hint?: EventHint) =>
      runtime.hub.scope.captureEvent(event, hint),
    captureException: <Thrown>(
      exception: Thrown,
      hint?: CaptureContext | EventHint
    ) => runtime.hub.scope.captureException(exception, toHint(hint)),
    captureFeedback: (
      params: FeedbackParams,
      hint?: FeedbackHint,
      scope?: Scope
    ) => captureFeedback(runtime.hub, params, hint, scope),
    captureMessage: (
      message: string | Template,
      context?: CaptureContext | Severity
    ) => {
      const given = inspect(context);
      const level = isString(given) ? given : undefined;
      return runtime.hub.scope.captureMessage(
        message,
        // SAFETY: A text argument is a severity level.
        level as Severity | undefined,
        level === undefined && context !== undefined
          ? { captureContext: objectOf(context) }
          : undefined
      );
    },
    captureSession: (end?: boolean) => captureSession(runtime.hub, end),
    endSession: () => endSession(runtime.hub),
    lastEventId: () => isolation().lastEventId(),
    sendFeedback: (params: FeedbackParams, hint?: FeedbackHint) =>
      sendFeedback(runtime.hub, params, hint),
    setAttribute: (key: string, value: Detail) => {
      isolation().setAttribute(key, value);
    },
    setAttributes: (attributes: Attributes) => {
      isolation().setAttributes(attributes);
    },
    setContext: (name: string, context: Loose | null) => {
      isolation().setContext(name, context);
    },
    setConversationId: (id: string | null | undefined) => {
      isolation().setConversationId(id);
    },
    setExtra: (key: string, value: Detail) => {
      isolation().setExtra(key, value);
    },
    setExtras: (extras: Loose) => {
      isolation().setExtras(extras);
    },
    setTag: (key: string, value: Primitive) => {
      isolation().setTag(key, value);
    },
    setTags: (tags: Record<string, Primitive>) => {
      isolation().setTags(tags);
    },
    setUser: (user: User | null) => {
      isolation().setUser(user);
    },
    showReportDialog: (options?: ReportDialogOptions) =>
      showReportDialog(runtime.hub, options),
    startSession: (context?: SessionUpdate) =>
      startSession(runtime.hub, context),
  };
};

/** Functions that work with spans and traces. */
const createTracing = (runtime: Runtime) => {
  const tracer = () => runtime.hub.tracer;
  return {
    continueTrace: <Result>(
      headers: { sentryTrace?: string; baggage?: string | string[] | null },
      run: () => Result
    ) => tracer().continueTrace(headers, run),
    getActiveSpan: () => runtime.hub.scope.span,
    getRootSpan: (span: Span) => span.root,
    getSpanDescendants: spanDescendants,
    getTraceData: (options?: {
      span?: Span;
      scope?: Scope;
      propagateTraceparent?: boolean;
    }) => tracer().traceData(options),
    reportPageLoaded: (client = runtime.hub.client) => {
      client?.emit("endPageloadSpan");
    },
    /** Keep a span active until it ends, also across later tasks. */
    setActiveSpanInBrowser: (span: Span) => {
      const { scope } = runtime.hub;
      const previous = scope.span;
      if (previous === span) {
        return;
      }
      const end = span.end.bind(span);
      span.end = (time) => {
        scope.span = previous;
        end(time);
      };
      scope.span = span;
    },
    setMeasurement: (
      name: string,
      value: number,
      unit: string,
      span = runtime.hub.scope.span
    ) => addMeasurement(span, name, value, unit),
    spanToBaggageHeader: (span: Span) => writeBaggage(tracer().contextOf(span)),
    spanToJSON: (span: Span) => span.getSpanJSON(),
    spanToStaticSpanJSON: (span: Span) => span.getStaticSpanJSON(),
    spanToTraceHeader: (span: Span) => {
      const { spanId, traceId } = span.spanContext();
      return traceHeader(traceId, spanId, span.sampled);
    },
    startBrowserTracingNavigationSpan: (
      client: Client,
      options: SpanOptions,
      info?: NavigationInfo
    ) => startNavigationSpan(client, options, info),
    startBrowserTracingPageLoadSpan: (
      client: Client,
      options: SpanOptions,
      trace?: { sentryTrace?: string; baggage?: string }
    ) => startPageLoadSpan(client, options, trace),
    startInactiveSpan: (options: SpanOptions) =>
      tracer().startInactive(options),
    startNewTrace: <Result>(run: () => Result) => tracer().startNewTrace(run),
    startSpan: <Result>(options: SpanOptions, run: (span: Span) => Result) =>
      tracer().start(options, run),
    startSpanManual: <Result>(
      options: SpanOptions,
      run: (span: Span, finish: () => void) => Result
    ) => tracer().startManual(options, run),
    suppressTracing: <Result>(run: () => Result) =>
      runtime.hub.withScope((scope) => {
        scope.tracingSuppressed = true;
        return run();
      }),
    updateSpanName: (span: Span, name: string) => {
      span.updateName(name);
      span.setAttribute(names.customName, name);
    },
    withActiveSpan: <Result>(
      span: Span | null,
      run: (scope: Scope) => Result
    ) => tracer().withActive(span, run),
  };
};

type ScopeCallback<Result> = (scope: Scope) => Result;
/** Functions that reach the client and its scopes. */
const createControl = (runtime: Runtime) => {
  const withScope = <Result>(
    ...args:
      | [ScopeCallback<Result>]
      | [Scope | undefined, ScopeCallback<Result>]
  ): Result => {
    if (args.length === 1) {
      return runtime.hub.withScope(args[0]);
    }
    const [scope, run] = args;
    return scope
      ? runtime.hub.withScopeOf(scope, run)
      : runtime.hub.withScope(run);
  };
  const withIsolationScope = <Result>(
    ...args:
      | [ScopeCallback<Result>]
      | [Scope | undefined, ScopeCallback<Result>]
  ): Result => {
    // A browser page has one isolation scope, so a given one is not used.
    const run = args.length === 1 ? args[0] : args[1];
    return runtime.hub.withScope(() => run(runtime.hub.isolationScope));
  };
  return {
    addIntegration: (integration: Integration) => {
      runtime.hub.client?.addIntegration(integration);
    },
    close: async (timeout?: number) =>
      (await runtime.hub.client?.close(timeout)) ?? false,
    flush: async (timeout?: number) =>
      (await runtime.hub.client?.flush(timeout)) ?? false,
    forceLoad: () => {
      // The SDK is always loaded.
    },
    getClient: () => runtime.hub.client,
    getCurrentScope: () => runtime.hub.scope,
    getFeedback: () => feedbackFrom(runtime.hub.client),
    getGlobalScope: () => runtime.hub.globalScope,
    getIsolationScope: () => runtime.hub.isolationScope,
    getReplay: () => replayFrom(runtime.hub.client),
    init: (options?: InitOptions) => runtime.init(options),
    isEnabled: () => runtime.hub.client?.enabled ?? false,
    isInitialized: () => runtime.hub.client !== undefined,
    onLoad: (run: () => void) => run(),
    setCurrentClient: (client: Client) => {
      runtime.hub.scope.setClient(client);
    },
    withIsolationScope,
    withScope,
  };
};

const profilerCall = (
  runtime: Runtime,
  name: "startUIProfiler" | "stopUIProfiler"
) => {
  const { client } = runtime.hub;
  if (client?.getIntegrationByName("BrowserProfiling")) {
    client.emit(name);
  }
};
/** Namespaces that follow the current hub. */
const createNamespaces = (runtime: Runtime) => {
  const log =
    (level: LogLevel) =>
    (
      message: string | Template,
      attributes?: Attributes,
      options?: { scope?: Scope }
    ) =>
      createLogger(runtime.hub)[level](message, attributes, options);
  return {
    logger: {
      debug: log("debug"),
      error: log("error"),
      fatal: log("fatal"),
      fmt: parameterize,
      info: log("info"),
      trace: log("trace"),
      warn: log("warn"),
    },
    metrics: {
      count: (name: string, value?: number, options?: MetricOptions) =>
        createMetrics(runtime.hub).count(name, value, options),
      distribution: (name: string, value: number, options?: MetricOptions) =>
        createMetrics(runtime.hub).distribution(name, value, options),
      gauge: (name: string, value: number, options?: MetricOptions) =>
        createMetrics(runtime.hub).gauge(name, value, options),
    },
    uiProfiler: {
      startProfiler: () => profilerCall(runtime, "startUIProfiler"),
      stopProfiler: () => profilerCall(runtime, "stopUIProfiler"),
    },
  };
};

/** Integrations that the original loads as separate scripts. */
const lazy = {
  browserProfilingIntegration,
  captureConsoleIntegration,
  contextLinesIntegration,
  dedupeIntegration,
  extraErrorDataIntegration,
  feedbackModalIntegration,
  feedbackScreenshotIntegration,
  graphqlClientIntegration,
  httpClientIntegration,
  linkedErrorsIntegration,
  moduleMetadataIntegration,
  replayCanvasIntegration,
  replayIntegration,
  reportingObserverIntegration,
  rewriteFramesIntegration,
};
const statics = {
  ...lazy,
  BrowserClient: Client,
  SDK_VERSION: sdkVersion,
  SEMANTIC_ATTRIBUTE_SENTRY_OP: names.op,
  SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN: names.origin,
  SEMANTIC_ATTRIBUTE_SENTRY_SAMPLE_RATE: names.sampleRate,
  Scope,
  WINDOW: globalThis,
  applySourceContextToFrame,
  breadcrumbsIntegration,
  browserApiErrorsIntegration,
  browserSessionIntegration,
  browserTracingIntegration,
  chromeStackLineParser,
  consoleIntegration,
  consoleLoggingIntegration,
  createTransport,
  createUserFeedbackEnvelope,
  defaultStackLineParsers,
  defaultStackParser,
  elementTimingIntegration,
  eventFiltersIntegration,
  eventFromException,
  eventFromMessage,
  exceptionFromError,
  feedbackAsyncIntegration: feedbackIntegration,
  feedbackIntegration,
  fetchStreamPerformanceIntegration,
  functionToStringIntegration,
  geckoStackLineParser,
  getDefaultIntegrations,
  globalHandlersIntegration,
  httpContextIntegration,
  isBotUserAgent,
  lazyLoadIntegration: createLazyLoader(lazy),
  makeFetchTransport,
  opera10StackLineParser,
  opera11StackLineParser,
  parameterize,
  spanStreamingIntegration,
  webVitalsIntegration,
  winjsStackLineParser,
  withStaticSpan,
  withStreamedSpan,
};

/** Build the functions of the `Sentry` global for one runtime. */
export const createApi = (runtime: Runtime) => ({
  ...statics,
  ...createCapture(runtime),
  ...createTracing(runtime),
  ...createControl(runtime),
  ...createNamespaces(runtime),
});
export type SentryApi = ReturnType<typeof createApi>;
