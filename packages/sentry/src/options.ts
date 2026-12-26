import type { Client } from "./client.js";
import type { Pattern } from "./detail.js";
import type { DsnLike } from "./dsn.js";
import type {
  Breadcrumb,
  BreadcrumbHint,
  EventHint,
  SentryEvent,
  SdkInfo,
  StaticSpan,
} from "./events.js";
import type { StreamedSpan } from "./quiet-span.js";
import type { SamplingInput } from "./sampling.js";
import type { Capture } from "./scope.js";
import type { Eventually } from "./settle.js";
import type { StackLineParser, StackParser } from "./stack.js";
import type { Log, Metric } from "./telemetry.js";
import type { Transport, TransportOptions } from "./transport.js";
import type { CollectBehavior } from "./urls.js";

/** A part of the SDK that can be added or removed by name. */
export interface Integration {
  name: string;
  isDefaultInstance?: boolean;
  beforeSetup?: (client: Client) => void;
  setupOnce?: () => void;
  setup?: (client: Client) => void;
  afterAllSetup?: (client: Client) => void;
  preprocessEvent?: (
    event: SentryEvent,
    hint: EventHint,
    client: Client
  ) => void;
  processEvent?: (
    event: SentryEvent,
    hint: EventHint,
    client: Client
  ) => Eventually<SentryEvent | null>;
  processSpan?: (span: StreamedSpan, client: Client) => void;
  processSegmentSpan?: (span: StreamedSpan, client: Client) => void;
}

export type HttpBody =
  | "incomingRequest"
  | "outgoingRequest"
  | "incomingResponse"
  | "outgoingResponse";
/** What the SDK may read from the page. Everything is on by default, as in Sentry. */
export interface DataCollection {
  userInfo: boolean;
  cookies: CollectBehavior;
  httpHeaders: { request: CollectBehavior; response: CollectBehavior };
  httpBodies: HttpBody[];
  urlQueryParams: CollectBehavior;
  graphQL: { document: boolean; variables: boolean };
  genAI: { inputs: boolean; outputs: boolean };
  databaseQueryData: boolean;
  queues: boolean;
  stackFrameVariables: CollectBehavior;
  frameContextLines: number;
}
export type DataCollectionInput = Partial<
  Omit<DataCollection, "genAI" | "graphQL" | "httpHeaders">
> & {
  genAI?: Partial<DataCollection["genAI"]>;
  graphQL?: Partial<DataCollection["graphQL"]>;
  httpHeaders?: CollectBehavior | Partial<DataCollection["httpHeaders"]>;
};

export type IgnoreSpan =
  | string
  | RegExp
  | {
      name?: string | RegExp;
      op?: string | RegExp;
      attributes?: Record<
        string,
        string | RegExp | number | boolean | (string | number | boolean)[]
      >;
    };

export type BeforeSendSpan = (span: StreamedSpan) => StreamedSpan;
/** A span callback for the static lifecycle, made by withStaticSpan. */
export type StaticSpanCallback = ((span: StaticSpan) => StaticSpan) & {
  _static: true;
};

/** Options that Sentry.init accepts. */
export interface InitOptions {
  dsn?: DsnLike | undefined;
  enabled?: boolean | undefined;
  debug?: boolean;
  release?: string | undefined;
  environment?: string | undefined;
  dist?: string | undefined;
  tunnel?: string | undefined;
  orgId?: string | number;
  sampleRate?: number;
  tracesSampleRate?: number | boolean;
  tracesSampler?: (context: SamplingInput) => number | boolean;
  traceLifecycle?: "stream" | "static";
  tracePropagationTargets?: (string | RegExp)[];
  propagateTraceparent?: boolean;
  strictTraceContinuation?: boolean;
  parentSpanIsAlwaysRootSpan?: boolean;
  maxBreadcrumbs?: number;
  attachStacktrace?: boolean;
  sendClientReports?: boolean;
  normalizeDepth?: number;
  normalizeMaxBreadth?: number;
  maxValueLength?: number;
  ignoreErrors?: Pattern[];
  allowUrls?: Pattern[];
  denyUrls?: Pattern[];
  ignoreTransactions?: Pattern[];
  ignoreSpans?: IgnoreSpan[];
  enhanceFetchErrorMessages?: "always" | "report-only" | false;
  dataCollection?: DataCollectionInput;
  replaysSessionSampleRate?: number;
  replaysOnErrorSampleRate?: number;
  profilesSampleRate?: number;
  profileSessionSampleRate?: number;
  profileLifecycle?: "manual" | "trace";
  integrations?:
    | Integration[]
    | ((defaults: Integration[]) => Integration | Integration[]);
  defaultIntegrations?: Integration[] | false;
  initialScope?: Capture;
  beforeSend?: (
    event: SentryEvent,
    hint: EventHint
  ) => Eventually<SentryEvent | null>;
  beforeSendTransaction?: (
    event: SentryEvent,
    hint: EventHint
  ) => Eventually<SentryEvent | null>;
  beforeSendSpan?: BeforeSendSpan | StaticSpanCallback;
  beforeBreadcrumb?: (
    breadcrumb: Breadcrumb,
    hint?: BreadcrumbHint
  ) => Breadcrumb | null;
  beforeSendLog?: (log: Log) => Log | null;
  beforeSendMetric?: (metric: Metric) => Metric | null;
  stackParser?: StackParser | StackLineParser[];
  transport?: (options: TransportOptions) => Transport;
  transportOptions?: Partial<TransportOptions>;
  routeProvider?: RouteProvider;
  cdnBaseUrl?: string;
  skipBrowserExtensionCheck?: boolean;
  _metadata?: { sdk?: SdkInfo };
  _experiments?: Record<string, boolean | number>;
  _flushInterval?: number;
  /** Set while personal data is withheld. Replays then show the layout only. */
  _maskReplay?: boolean;
}
/** Names the current route for spans that have no better name. */
export type RouteProvider = () => string | undefined;

/** Options after init has filled in the parts a client needs. */
export type ClientOptions = Omit<
  InitOptions,
  "integrations" | "stackParser" | "transport"
> & {
  integrations: Integration[];
  stackParser: StackParser;
  transport: (options: TransportOptions) => Transport;
};

const bodies: HttpBody[] = [
  "incomingRequest",
  "outgoingRequest",
  "incomingResponse",
  "outgoingResponse",
];
const isBehavior = (
  value: Exclude<NonNullable<DataCollectionInput["httpHeaders"]>, boolean>
): value is Exclude<CollectBehavior, boolean> =>
  "allow" in value || "deny" in value;

const readHeaders = (
  input: DataCollectionInput["httpHeaders"]
): DataCollection["httpHeaders"] => {
  if (input === true || input === false) {
    return { request: input, response: input };
  }
  if (input && isBehavior(input)) {
    return { request: input, response: input };
  }
  return { request: input?.request ?? true, response: input?.response ?? true };
};

export const readDataCollection = (
  input: DataCollectionInput = {}
): DataCollection => ({
  cookies: input.cookies ?? true,
  databaseQueryData: input.databaseQueryData ?? true,
  frameContextLines: input.frameContextLines ?? 5,
  genAI: { inputs: true, outputs: true, ...input.genAI },
  graphQL: { document: true, variables: true, ...input.graphQL },
  httpBodies: input.httpBodies ?? bodies,
  httpHeaders: readHeaders(input.httpHeaders),
  queues: input.queues ?? true,
  stackFrameVariables: input.stackFrameVariables ?? true,
  urlQueryParams: input.urlQueryParams ?? true,
  userInfo: input.userInfo ?? true,
});

export const tracingEnabled = (
  options: InitOptions | ClientOptions | undefined
) =>
  options !== undefined &&
  ((options.tracesSampleRate ?? undefined) !== undefined ||
    options.tracesSampler !== undefined);
