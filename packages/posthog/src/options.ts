import type { observeVitals } from "@ownside/core/vitals";
import type { CanvasRegion } from "@ownside/replay/canvas";
import type { InputKind } from "@ownside/replay/privacy";
import type { SamplingOptions } from "@ownside/replay/record";
import type { SlimOptions } from "@ownside/replay/snapshot";

import type { PostHog } from "./client.js";
import type { MetricSample } from "./metric-series.js";
import type { Properties, Value } from "./values.js";
import type { VitalMetric } from "./web-vitals.js";

export type ConfigDefaults =
  | "2025-05-24"
  | "2025-11-30"
  | "2026-01-30"
  | "2026-05-30"
  | "2026-06-25"
  | "2026-08-29"
  | "2026-08-30"
  | "latest"
  | "unset";

export type Transport = "XHR" | "fetch" | "sendBeacon";

/** An event as `before_send` and event listeners see it. */
export interface CaptureResult {
  uuid: string;
  event: string;
  properties: Properties;
  $set?: Properties;
  $set_once?: Properties;
  $unset?: string[];
  timestamp?: Date;
  [key: string]: Value;
}
export type BeforeSend = (event: CaptureResult) => CaptureResult | null;

export interface RequestReply {
  statusCode: number;
  text?: string;
  json?: Value;
  error?: Error;
}

export interface RageclickOptions {
  /** Ignore clicks on controls that contain one of these words. `true` selects a built-in list. */
  content_ignorelist?: boolean | string[];
  css_selector_ignorelist?: string[];
  click_count?: number;
  ignore_text_selection?: boolean;
  threshold_px?: number;
  timeout_ms?: number;
}

export interface AutocaptureOptions {
  url_allowlist?: (string | RegExp)[];
  url_ignorelist?: (string | RegExp)[];
  dom_event_allowlist?: ("click" | "change" | "submit")[];
  element_allowlist?: string[];
  css_selector_allowlist?: string[];
  css_selector_ignorelist?: string[];
  element_attribute_ignorelist?: string[];
  capture_copied_text?: boolean;
  /** Send the value of fields that match. Defaults to fields marked with data-ph-capture-value. */
  capture_value_css_selector_allowlist?:
    | string[]
    | ((element: Element) => boolean);
}

export interface DeadClicksOptions {
  element_attribute_ignorelist?: string[];
  css_selector_ignorelist?: string[];
  capture_clicks_with_modifier_keys?: boolean;
  scroll_threshold_ms?: number;
  selection_change_threshold_ms?: number;
  mutation_threshold_ms?: number;
}

export interface HeatmapOptions {
  flush_interval_milliseconds?: number;
}

export interface PageviewOptions {
  path?: boolean;
  search?: boolean;
  hash?: boolean;
}

export interface PerformanceOptions {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  network_timing?: boolean;
  web_vitals?: boolean;
  web_vitals_allowed_metrics?: VitalMetric[];
  web_vitals_attribution?: boolean | VitalMetric[];
  web_vitals_delayed_flush_ms?: number;
  __preview_web_vitals_soft_navs?: boolean;
  __web_vitals_max_value?: number;
}

export interface ExceptionOptions {
  capture_unhandled_errors?: boolean;
  capture_unhandled_rejections?: boolean;
  capture_console_errors?: boolean;
}

export interface ErrorTrackingOptions {
  captureExtensionExceptions?: boolean;
  exception_steps?: { enabled?: boolean; max_bytes?: number };
  /** Name the release by its ID, or by its name and version. */
  release?: { id?: string; name?: string; version?: string; build?: string };
  exceptionRateLimiterBucketSize?: number;
  exceptionRateLimiterRefillRate?: number;
  __exceptionRateLimiterBucketSize?: number;
  __exceptionRateLimiterRefillRate?: number;
}

export interface NetworkRequestRecord {
  name: string;
  entryType: string;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: string | null;
  responseBody?: string | null;
  [key: string]: Value;
}

/** Record all payloads, or only those with these content types. */
export interface PayloadChoice {
  request?: boolean | string[];
  response?: boolean | string[];
}
export interface SessionRecordingOptions {
  blockClass?: string | RegExp;
  blockSelector?: string | null;
  ignoreClass?: string | RegExp;
  maskTextClass?: string | RegExp;
  maskTextSelector?: string | null;
  maskAllInputs?: boolean;
  maskInputOptions?: Partial<Record<InputKind, boolean>>;
  maskInputFn?: (text: string, element?: HTMLElement) => string;
  /**
   * Decide for each select element. Anything other than "unmasked" hides its
   * value, and so does a function that fails.
   */
  selectMaskingFn?: (element: HTMLSelectElement) => "masked" | "unmasked";
  maskTextFn?: (text: string, element?: HTMLElement | null) => string;
  maskCapturedNetworkRequestFn?: (
    request: NetworkRequestRecord
  ) => NetworkRequestRecord | null | undefined;
  /**
   * Change or hide only the address of a request.
   * @deprecated Use `maskCapturedNetworkRequestFn`, which wins over this one.
   */
  maskNetworkRequestFn?: (request: {
    url: string;
  }) => { url?: string } | null | undefined;
  slimDOMOptions?: boolean | "all" | SlimOptions;
  collectFonts?: boolean;
  inlineStylesheet?: boolean;
  /** Join the recordings of frames from other origins. Each side names the other. */
  recordCrossOriginIframes?: boolean;
  /** In a frame: origins of the pages that may receive its recording. Defaults to none. */
  allowedParentOrigins?: string[];
  /** Around frames: origins whose recordings are accepted. Defaults to none. */
  allowedFrameOrigins?: string[];
  recordHeaders?: boolean | PayloadChoice;
  recordBody?: boolean | PayloadChoice;
  /** Replace every attribute value with asterisks. */
  maskAllElementAttributes?: boolean;
  maskAttributeFn?: (name: string, value: string, element: Element) => string;
  sampling?: SamplingOptions;
  full_snapshot_interval_millis?: number;
  /**
   * The time between full snapshots while a recording waits for a trigger.
   * From 1,000 to 3,600,000, and 60,000 by default.
   */
  trigger_pending_buffer_interval_millis?: number;
  /** How many times one element may change its attributes, up to 100. */
  __mutationThrottlerBucketSize?: number;
  /** How many of those changes return each second. */
  __mutationThrottlerRefillRate?: number;
  /** Drop changes to the page that are larger than this many characters of JSON. */
  __mutationBytesBucketSize?: number;
  /** How many of those characters return each second. */
  __mutationBytesRefillRate?: number;
  compress_events?: boolean;
  session_idle_threshold_ms?: number;
  captureCanvas?: {
    recordCanvas?: boolean | null;
    canvasFps?: number | null;
    canvasQuality?: string | null;
  };
  strictMinimumDuration?: boolean;
  canvasCapture?: {
    /** From 0.1 to 1, compared with the size of the canvas on the page. */
    resolutionScale?: number;
    /** Name the parts to paint black. Without a valid list the picture is skipped. */
    maskRegionsFn?: (
      canvas: HTMLCanvasElement
    ) => readonly CanvasRegion[] | null | undefined;
  };
  /** Has no effect, because this package always reads bodies in parts. */
  streamNetworkBody?: boolean;
  captureJsonLd?: boolean;
  sampleRate?: number;
}

export interface BootstrapOptions {
  distinctID?: string;
  isIdentifiedID?: boolean;
  featureFlags?: Record<string, boolean | string>;
  featureFlagPayloads?: Record<string, Value>;
  sessionID?: string;
}

export interface LogsOptions {
  captureConsoleLogs?: boolean;
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
  resourceAttributes?: Properties;
  flushIntervalMs?: number;
  maxBufferSize?: number;
  maxLogsPerInterval?: number;
  beforeSend?: LogFilter | LogFilter[];
}
export type LogLevel = "debug" | "error" | "fatal" | "info" | "trace" | "warn";
export interface LogRecord {
  body: string;
  level?: LogLevel;
  attributes?: Properties;
  trace_id?: string;
  span_id?: string;
  trace_flags?: number;
}
export type LogFilter = (record: LogRecord) => LogRecord | null;

export type MetricFilter = (sample: MetricSample) => MetricSample | null;
export interface NetworkMetricsOptions {
  /** Metric name, or a function that returns one. An empty name skips the request. */
  name?: string | ((request: { method: string; url: string }) => string);
  /** Extra attributes. They replace the standard ones with the same name. */
  attributes?: (
    request: { method: string; url: string },
    result: { status: number | undefined; durationMs: number }
  ) => Properties;
}
export interface MetricsOptions {
  beforeSend?: MetricFilter | MetricFilter[];
  maxSeriesPerFlush?: number;
  /** Measure the page's own fetch and XMLHttpRequest calls. */
  network?: boolean | NetworkMetricsOptions;
  /** Measure feature flag requests. */
  flags?: boolean;
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
  resourceAttributes?: Properties;
  flushIntervalMs?: number;
}

export interface SegmentEvent {
  event: string;
  anonymousId?: string | null;
  userId?: string | null;
  properties?: Properties;
}
export interface SegmentContext {
  event: SegmentEvent;
}
interface SegmentUser {
  id: () => string | null | undefined;
  anonymousId: () => string | null | undefined;
}
/** The part of Segment's Analytics.js that PostHog uses. */
export interface SegmentAnalytics {
  user: () => SegmentUser | Promise<SegmentUser>;
  register: (plugin: SegmentPlugin) => Promise<object | undefined>;
}
type SegmentHook = (context: SegmentContext) => SegmentContext;
export interface SegmentPlugin {
  name: string;
  type: "enrichment";
  version: string;
  isLoaded: () => boolean;
  load: () => Promise<void>;
  track: SegmentHook;
  page: SegmentHook;
  identify: SegmentHook;
  screen: SegmentHook;
}
type PropertyFilter = (properties: Properties) => Properties | null;
export interface SegmentOptions {
  analytics: SegmentAnalytics;
  filterProperties?: PropertyFilter | PropertyFilter[];
}

export interface WebMcpOptions {
  /** Ask agents why they call a tool. Defaults to true. */
  intent?: boolean;
  /** Ask agents which model they run. Defaults to true. */
  model?: boolean;
}

/** An event with the person and groups that it belongs to. */
export interface SiteAppEvent {
  event: Properties & { event: string; properties: Properties };
  person: { properties: Value };
  groups: Record<string, { id: Value; type: string; properties: Value }>;
}
export interface SiteApp {
  id: number | string;
  init: (context: {
    posthog: PostHog;
    /** Call this once the app is ready, or with false when it failed. */
    callback: (success: boolean) => void;
  }) => { processEvent?: (event: SiteAppEvent) => void } | undefined;
}

export interface PostHogOptions {
  api_host?: string;
  /** Load settings and account data from this host. Scripts are never loaded. */
  asset_host?: string | null;
  flags_api_host?: string | null;
  ui_host?: string | null;
  api_transport?: Transport;
  rewriteRequestPath?: (url: URL) => URL | string;
  defaults?: ConfigDefaults;
  name?: string;
  token?: string;

  autocapture?: boolean | AutocaptureOptions;
  rageclick?: boolean | RageclickOptions;
  capture_pageview?: boolean | "history_change" | PageviewOptions;
  capture_pageleave?: boolean | "if_capture_pageview";
  capture_heatmaps?: boolean | HeatmapOptions;
  enable_heatmaps?: boolean;
  capture_dead_clicks?: boolean | DeadClicksOptions;
  capture_performance?: boolean | PerformanceOptions;
  capture_exceptions?: boolean | ExceptionOptions;
  error_tracking?: ErrorTrackingOptions;
  disable_scroll_properties?: boolean;
  scroll_root_selector?: string | string[];
  mask_all_text?: boolean;
  mask_all_element_attributes?: boolean;

  persistence?:
    | "cookie"
    | "localStorage"
    | "localStorage+cookie"
    | "memory"
    | "sessionStorage";
  persistence_name?: string;
  persistence_save_debounce_ms?: number;
  cookie_expiration?: number;
  cookie_persisted_properties?: string[];
  cookieWinsOnConflict?: boolean;
  cross_subdomain_cookie?: boolean;
  secure_cookie?: boolean;
  disable_persistence?: boolean;
  split_storage?: boolean;
  session_idle_timeout_seconds?: number;

  bootstrap?: BootstrapOptions;
  get_device_id?: (id: string) => string;
  person_profiles?: "always" | "identified_only" | "never";
  reuseAnonymousId?: boolean;
  internal_or_test_user_hostname?: string | RegExp;

  cookieless_mode?: "always" | "on_reject";
  opt_out_capturing_by_default?: boolean;
  opt_out_persistence_by_default?: boolean;
  opt_out_capturing_persistence_type?: "cookie" | "localStorage";
  opt_out_capturing_cookie_prefix?: string | null;
  consent_persistence_name?: string | null;
  opt_out_useragent_filter?: boolean;
  __preview_capture_bot_pageviews?: boolean;
  custom_blocked_useragents?: string[];
  respect_dnt?: boolean;

  save_campaign_params?: boolean;
  custom_campaign_params?: string[];
  save_referrer?: boolean;
  mask_personal_data_properties?: boolean;
  clean_address?: (url: string) => string;
  custom_personal_data_properties?: string[];
  disable_capture_url_hashes?: boolean;
  get_current_url?: (url: string) => string;
  detect_google_search_app?: boolean;
  disableDeviceModel?: boolean;
  property_denylist?: string[];
  properties_string_max_length?: number;
  before_send?: BeforeSend | BeforeSend[];
  sanitize_properties?:
    | ((properties: Properties, event: string) => Properties)
    | null;

  request_batching?: boolean;
  request_queue_config?: { flush_interval_ms?: number };
  request_headers?: Record<string, string>;
  fetch_options?: { cache?: RequestCache; next?: Value };
  disable_beacon?: boolean;
  disable_compression?: boolean;
  rate_limiting?: { events_per_second?: number; events_burst_limit?: number };
  on_request_error?: (reply: RequestReply) => void;

  advanced_disable_flags?: boolean;
  advanced_disable_feature_flags?: boolean;
  advanced_disable_feature_flags_on_first_load?: boolean;
  advanced_only_evaluate_survey_feature_flags?: boolean;
  advanced_feature_flags_dedup_per_session?: boolean;
  advanced_enable_surveys?: boolean;
  evaluation_contexts?: string[];
  flag_keys?: string[];
  feature_flag_cache_ttl_ms?: number;
  feature_flag_request_timeout_ms?: number;
  feature_flag_request_max_retries?: number;
  remote_config_refresh_interval_ms?: number;

  disable_surveys?: boolean;
  disable_surveys_automatic_display?: boolean;
  surveys_request_timeout_ms?: number;
  surveys?: { prefillFromUrl?: boolean };
  override_display_language?: string;

  disable_session_recording?: boolean;
  enable_recording_console_log?: boolean;
  session_recording?: SessionRecordingOptions;

  disable_conversations?: boolean;
  /** Appearance of the support chat that the project turned on. */
  conversations?: { theme?: ConversationTheme };
  /** Your own ID for the visitor, with proof from your server. Both are required. */
  identity_distinct_id?: string;
  /** HMAC of `identity_distinct_id`, created on your server. */
  identity_hash?: string;
  /** More details of the visitor that your server signed. */
  identity_claims?: Record<string, IdentityClaim>;
  disable_product_tours?: boolean;
  disable_web_experiments?: boolean;
  opt_in_site_apps?: boolean;
  /**
   * Code of the project's site apps. PostHog's script would download it. An app
   * runs when `opt_in_site_apps` is on and the project lists its ID.
   */
  site_apps?: SiteApp[];
  /** Report how AI agents use the tools that the page registers through WebMCP. */
  capture_webmcp?: boolean | WebMcpOptions;
  /** Add visitor and session headers to requests for these hosts, or for all of them. */
  tracing_headers?: boolean | string[];
  addTracingHeaders?: boolean | string[];
  __add_tracing_headers?: boolean | string[];
  /** Hostnames or origins that receive a W3C `traceparent` header. */
  trace_propagation_targets?: string[];
  logs?: LogsOptions;
  metrics?: MetricsOptions;

  /** Share the visitor with Segment and enrich its events. */
  segment?: SegmentAnalytics | SegmentOptions;
  /** Connect a chat widget that the page loads itself. */
  integrations?: { crispChat?: boolean; intercom?: boolean };

  /** Runs before the first event and before settings load. */
  loaded?: (client: PostHog) => void;
  debug?: boolean;
}

/** One signed detail of a visitor, such as an account ID. */
export interface IdentityClaim {
  value: string;
  hash: string;
  /** Seconds since the epoch. */
  expires_at?: number;
}
export interface ConversationColors {
  primary?: string;
  primaryText?: string;
  background?: string;
  surface?: string;
  text?: string;
  mutedText?: string;
  border?: string;
  agentBubble?: string;
}
/** CSS values for the support chat. */
export interface ConversationTheme extends ConversationColors {
  fontFamily?: string;
  borderRadius?: string;
  launcherShadow?: string;
  windowShadow?: string;
  colorScheme?: "auto" | "dark" | "light";
  /** Colors that replace the others in a dark color scheme. */
  dark?: ConversationColors;
}

/** Older names that `init` still accepts. */
export interface DeprecatedOptions {
  process_person?: PostHogOptions["person_profiles"];
  xhr_headers?: Record<string, string>;
  cookie_name?: string;
  disable_cookie?: boolean;
  store_google?: boolean;
  verbose?: boolean;
  property_blacklist?: string[];
  advanced_disable_decide?: boolean;
  evaluation_environments?: string[];
  __preview_disable_beacon?: boolean;
  __preview_cookie_wins_on_conflict?: boolean;
}

type Defaulted =
  | "advanced_disable_flags"
  | "api_host"
  | "autocapture"
  | "bootstrap"
  | "capture_pageleave"
  | "capture_pageview"
  | "cookieWinsOnConflict"
  | "cookie_expiration"
  | "cookie_persisted_properties"
  | "cross_subdomain_cookie"
  | "custom_blocked_useragents"
  | "custom_campaign_params"
  | "custom_personal_data_properties"
  | "debug"
  | "defaults"
  | "detect_google_search_app"
  | "disable_capture_url_hashes"
  | "disable_persistence"
  | "disable_session_recording"
  | "disable_surveys"
  | "disable_web_experiments"
  | "error_tracking"
  | "feature_flag_request_max_retries"
  | "feature_flag_request_timeout_ms"
  | "get_device_id"
  | "mask_all_element_attributes"
  | "mask_all_text"
  | "mask_personal_data_properties"
  | "name"
  | "on_request_error"
  | "opt_out_capturing_by_default"
  | "opt_out_capturing_persistence_type"
  | "persistence"
  | "persistence_name"
  | "persistence_save_debounce_ms"
  | "person_profiles"
  | "properties_string_max_length"
  | "property_denylist"
  | "rageclick"
  | "request_batching"
  | "request_headers"
  | "save_campaign_params"
  | "save_referrer"
  | "secure_cookie"
  | "session_idle_timeout_seconds"
  | "session_recording"
  | "split_storage"
  | "surveys_request_timeout_ms"
  | "token";
export type Config = PostHogOptions & Required<Pick<PostHogOptions, Defaulted>>;
export type InitOptions = PostHogOptions & DeprecatedOptions;
