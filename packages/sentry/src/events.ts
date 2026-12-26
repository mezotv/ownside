import type { Detail, Loose } from "./detail.js";
import type { Template } from "./normalize.js";
import type { Scope } from "./scope.js";

export type Severity = "fatal" | "error" | "warning" | "log" | "info" | "debug";

export interface StackFrame {
  filename?: string | undefined;
  function?: string | undefined;
  lineno?: number | undefined;
  colno?: number | undefined;
  in_app?: boolean;
  abs_path?: string;
  debug_id?: string | undefined;
  module?: string;
  module_metadata?: Detail;
  pre_context?: string[];
  context_line?: string | undefined;
  post_context?: string[];
}
export interface Mechanism {
  type?: string;
  handled?: boolean;
  synthetic?: boolean;
  data?: Loose;
  source?: string;
  exception_id?: number;
  parent_id?: number;
  is_exception_group?: boolean;
}
export interface Exception {
  type?: string | undefined;
  value?: string | undefined;
  mechanism?: Mechanism;
  stacktrace?: { frames?: StackFrame[] };
}
export interface Breadcrumb {
  type?: string;
  category?: string;
  message?: string | undefined;
  level?: Severity | undefined;
  event_id?: string | undefined;
  data?: Loose;
  timestamp?: number;
}
export interface User {
  [key: string]: Detail;
  id?: string | number | undefined;
  email?: string | undefined;
  username?: string | undefined;
  ip_address?: string | null | undefined;
}
export interface SpanLinkRecord {
  span_id: string;
  trace_id: string;
  sampled: boolean;
  attributes?: Attributes | undefined;
}
export interface TraceRecord {
  trace_id?: string;
  span_id?: string;
  parent_span_id?: string | undefined;
  op?: string | undefined;
  status?: string | undefined;
  origin?: string | undefined;
  data?: Loose | undefined;
  links?: SpanLinkRecord[] | undefined;
}
export interface Contexts {
  [name: string]: Loose | TraceRecord | null | undefined;
  trace?: TraceRecord;
}
export interface HttpRequestInfo {
  url?: string;
  method?: string;
  data?: Detail;
  query_string?: string;
  cookies?: Record<string, string>;
  headers?: Record<string, string> | undefined;
}
export type AttributeValue =
  | string
  | number
  | boolean
  | (string | number | boolean)[];
export interface UnitAttribute {
  value: AttributeValue;
  unit?: string;
}
export type Attributes = Record<string, Detail>;
export type Measurements = Record<string, { value: number; unit: string }>;

/** Data that travels with an event inside the SDK. It is never sent. */
export interface ProcessingMetadata {
  capturedSpanIsolationScope?: Scope | undefined;
  capturedSpanScope?: Scope | undefined;
  dynamicSamplingContext?: SamplingContext | undefined;
  hasGenAiSpans?: boolean;
  normalizedRequest?: HttpRequestInfo | undefined;
  spanCountBeforeProcessing?: number;
}

/** A span in the format that transaction events carry. */
export interface StaticSpan {
  span_id: string;
  trace_id: string;
  parent_span_id?: string | undefined;
  description?: string | undefined;
  op?: string | undefined;
  origin?: string | undefined;
  status?: string | undefined;
  start_timestamp: number;
  timestamp?: number | undefined;
  data: Attributes;
  links?: SpanLinkRecord[] | undefined;
  profile_id?: string | undefined;
  exclusive_time?: number | undefined;
  measurements?: Measurements | undefined;
  is_segment?: boolean;
}
export interface SdkInfo {
  name?: string | undefined;
  version?: string | undefined;
  integrations?: string[];
  packages?: { name: string; version: string }[];
  settings?: { infer_ip?: "auto" | "never" } | undefined;
}
export interface SentryEvent {
  type?: "transaction" | "feedback" | "replay_event" | "profile";
  event_id?: string | undefined;
  timestamp?: number | undefined;
  start_timestamp?: number;
  level?: Severity | undefined;
  message?: string;
  logentry?: { message: string; params: Detail[] };
  platform?: string;
  release?: string;
  dist?: string;
  environment?: string;
  logger?: string;
  server_name?: string;
  transaction?: string | undefined;
  transaction_info?: { source: string };
  exception?: { values?: Exception[] };
  breadcrumbs?: Breadcrumb[] | undefined;
  contexts?: Contexts;
  tags?: Record<string, Primitive> | undefined;
  extra?: Loose;
  user?: User;
  request?: HttpRequestInfo | undefined;
  fingerprint?: string[];
  sdk?: SdkInfo;
  spans?: StaticSpan[];
  measurements?: Measurements | undefined;
  modules?: Record<string, string>;
  debug_meta?: {
    images?: { type: string; code_file: string; debug_id: string }[];
  };
  /** Data for this SDK only. It is removed before sending. */
  sdkProcessingMetadata?: ProcessingMetadata;
  urls?: string[];
  error_ids?: string[];
  trace_ids?: string[];
  traces_by_segment?: [string, string][];
  segment_names?: string[];
  replay_start_timestamp?: number | undefined;
  replay_id?: string;
  replay_type?: string;
  segment_id?: number;
}
export type Primitive =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined;

export interface Attachment {
  data: string | Uint8Array;
  filename: string;
  contentType?: string;
  attachmentType?: string;
}
export interface EventHint {
  event_id?: string;
  originalException?: Detail | Template;
  syntheticException?: Error;
  captureContext?: CaptureContext;
  mechanism?: Mechanism;
  attachments?: Attachment[];
  integrations?: string[];
  includeReplay?: boolean;
  data?: { __sentry__?: boolean };
}
export type BreadcrumbHint = Record<string, Detail | Response>;
export type MaybeEvent = SentryEvent | null;
export type EventProcessor = ((
  event: SentryEvent,
  hint: EventHint
) => MaybeEvent | PromiseLike<MaybeEvent>) & { id?: string };

export interface ScopeContext {
  user?: User;
  level?: Severity | undefined;
  extra?: Loose;
  contexts?: Contexts;
  tags?: Record<string, Primitive>;
  attributes?: Attributes;
  fingerprint?: string[];
  propagationContext?: Propagation;
  conversationId?: string | undefined;
}
export interface ScopeLike {
  getScopeData: () => ScopeContext;
}
export type CaptureContext =
  | ScopeContext
  | ScopeLike
  | ((scope: never) => ScopeContext | ScopeLike);

/** Trace header values that travel between services. */
export type SamplingContext = Record<string, string | undefined>;
export interface Propagation {
  traceId: string;
  sampleRand: number;
  sampled?: boolean | undefined;
  parentSpanId?: string | undefined;
  propagationSpanId?: string | undefined;
  dsc?: SamplingContext | undefined;
}
