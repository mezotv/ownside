import type { Fields, Value } from "@ownside/core/values";
import type { NetworkRequest } from "@ownside/replay/network-plugin";

export const libraryVersion = "2.88.0";

/** Receives 1 or 0, or an object with `status` and `error` when `verbose` is set. */
export type Callback = (result: Value, data?: Value) => void;
/** Receives the arguments of one call and returns the replacement for them. */
export type Hook = (...args: Value[]) => Value;
export type HookName =
  | "before_identify"
  | "before_register"
  | "before_register_once"
  | "before_send_events"
  | "before_send_groups"
  | "before_send_people"
  | "before_track"
  | "before_unregister"
  | "on_track";
export type Channel =
  | "events"
  | "flags"
  | "groups"
  | "people"
  | "record"
  | "settings";
export type Route =
  | "engage"
  | "flags"
  | "groups"
  | "record"
  | "settings"
  | "track";
export type ConsentMode = "exempt" | "no_consent_required" | "require_consent";
export type PageViews =
  | boolean
  | "full-url"
  | "url-with-path"
  | "url-with-path-and-query-string";
export type ElementRule = (element: Element, event: Event) => boolean;

export interface RageClickOptions {
  click_count?: number;
  interactive_elements_only?: boolean;
  threshold_px?: number;
  timeout_ms?: number;
}
export interface AutocaptureOptions {
  /** Only report elements that match one of these. This limits the scope of autocapture. */
  allow_selectors?: string[];
  allow_element_callback?: ElementRule | null;
  allow_url_regexes?: RegExp[];
  block_attrs?: string[];
  block_element_callback?: ElementRule | null;
  block_selectors?: string[];
  block_url_regexes?: RegExp[];
  capture_extra_attrs?: string[];
  capture_text_content?: boolean;
  click?: boolean;
  dead_click?: boolean | { timeout_ms?: number };
  input?: boolean;
  page_leave?: boolean;
  pageview?: PageViews;
  rage_click?: boolean | RageClickOptions;
  scroll?: boolean;
  scroll_capture_all?: boolean;
  scroll_depth_percent_checkpoints?: number[];
  submit?: boolean;
}
export interface FlagPersistence {
  persistenceTtlMs?: number | null;
  variantLookupPolicy:
    | "networkFirst"
    | "networkOnly"
    | "persistenceUntilNetworkSuccess";
}
export interface FlagOptions {
  context?: Fields;
  persistence?: FlagPersistence;
}
export interface NetworkOptions {
  ignoreRequestFn?: (request: NetworkRequest) => boolean;
  ignoreRequestUrls?: (string | RegExp)[];
  initiatorTypes?: string[];
  recordBodyUrls?: {
    request?: (string | RegExp)[];
    response?: (string | RegExp)[];
  };
  recordHeaders?: { request?: string[]; response?: string[] };
  recordInitialRequests?: boolean;
}
export interface RecordingTrigger {
  percentage?: number;
  property_filters?: Fields;
}

/** The options of `mixpanel.init`, with the names that Mixpanel documents. */
export interface MixpanelSettings<Instance> {
  api_extra_query_params: Record<string, string | number | boolean>;
  api_host: string;
  api_hosts: Partial<Record<Channel, string>>;
  api_method: "GET" | "POST";
  api_payload_format: "base64" | "json";
  api_routes: Record<Route, string>;
  api_transport: string;
  app_host: string;
  autocapture: boolean | AutocaptureOptions;
  batch_autostart: boolean;
  batch_flush_interval_ms: number;
  batch_request_timeout_ms: number;
  batch_requests: boolean;
  batch_size: number;
  cdn: string;
  consent_mode: ConsentMode | null;
  cookie_domain: string;
  cookie_expiration: number;
  cookie_name: string;
  cross_site_cookie: boolean;
  cross_subdomain_cookie: boolean;
  debug: boolean;
  disable_cookie: boolean;
  disable_persistence: boolean;
  error_reporter: (error: Error | string, cause?: Error) => void;
  flags: boolean | FlagOptions;
  hooks: Partial<Record<HookName, Hook | Hook[]>>;
  ignore_dnt: boolean;
  img: boolean;
  ip: boolean;
  lib_base_path: string;
  loaded: (instance: Instance) => void;
  mp_loader: string | null;
  opt_out_persistence_by_default: boolean;
  opt_out_tracking_by_default: boolean;
  opt_out_tracking_cookie_prefix: string | null;
  opt_out_tracking_persistence_type: "cookie" | "localStorage";
  persistence: "cookie" | "localStorage";
  persistence_name: string;
  property_blacklist: string[];
  record_allowed_iframe_origins: string[];
  record_block_class: string | RegExp;
  record_block_selector: string | null;
  record_canvas: boolean;
  record_collect_fonts: boolean;
  record_console: boolean;
  record_heatmap_data: boolean;
  record_idle_timeout_ms: number;
  record_mask_all_inputs?: boolean;
  record_mask_all_text?: boolean;
  record_mask_input_selector?: string | string[];
  record_mask_inputs: boolean;
  record_mask_text_class?: string | RegExp;
  record_mask_text_selector?: string | string[];
  record_max_ms: number;
  record_min_ms: number;
  record_network: boolean;
  record_network_options: NetworkOptions;
  record_sessions_percent: number;
  record_unmask_input_selector?: string | string[];
  record_unmask_text_selector?: string | string[];
  recorder_src: string | null;
  recording_event_triggers: Record<string, RecordingTrigger>;
  remote_settings_mode: "disabled" | "fallback" | "strict";
  save_referrer: boolean;
  secure_cookie: boolean;
  skip_first_touch_marketing: boolean;
  stop_utm_persistence: boolean;
  store_google: boolean;
  targeting_src: string | null;
  test: boolean;
  track_links_timeout: number;
  track_marketing: boolean;
  track_pageview: PageViews;
  upgrade: boolean;
  verbose: boolean;
  visual_experiments: boolean;
  visual_experiments_hide_timeout_ms: number;
  xhr_headers: Record<string, string>;
}
export interface MixpanelConfig<
  Instance = never,
> extends MixpanelSettings<Instance> {
  callback_fn: string;
  name: string;
  token: string;
}

const nothing = () => {
  // The default callbacks ignore everything.
};
export const defaultRoutes: Record<Route, string> = {
  engage: "engage/",
  flags: "flags/",
  groups: "groups/",
  record: "record/",
  settings: "settings/",
  track: "track/",
};

/** Defaults of the pinned release. `api_payload_format` depends on the host. */
export const defaults = <Instance>(): MixpanelSettings<Instance> => ({
  api_extra_query_params: {},
  api_host: "https://api-js.mixpanel.com",
  api_hosts: {},
  api_method: "POST",
  api_payload_format: "base64",
  api_routes: defaultRoutes,
  api_transport: "XHR",
  app_host: "https://mixpanel.com",
  autocapture: false,
  batch_autostart: true,
  batch_flush_interval_ms: 5000,
  batch_request_timeout_ms: 90_000,
  batch_requests: true,
  batch_size: 50,
  cdn: "https://cdn.mxpnl.com",
  consent_mode: null,
  cookie_domain: "",
  cookie_expiration: 365,
  cookie_name: "",
  cross_site_cookie: false,
  cross_subdomain_cookie: true,
  debug: false,
  disable_cookie: false,
  disable_persistence: false,
  error_reporter: nothing,
  flags: false,
  hooks: {},
  ignore_dnt: false,
  img: false,
  ip: true,
  lib_base_path: "https://cdn.mxpnl.com/libs/",
  loaded: nothing,
  mp_loader: null,
  opt_out_persistence_by_default: false,
  opt_out_tracking_by_default: false,
  opt_out_tracking_cookie_prefix: null,
  opt_out_tracking_persistence_type: "localStorage",
  persistence: "cookie",
  persistence_name: "",
  property_blacklist: [],
  record_allowed_iframe_origins: [],
  record_block_class:
    /^(?:mp-block|fs-exclude|amp-block|rr-block|ph-no-capture)$/u,
  record_block_selector: "img, video, audio",
  record_canvas: false,
  record_collect_fonts: false,
  record_console: true,
  record_heatmap_data: false,
  record_idle_timeout_ms: 1_800_000,
  record_mask_inputs: true,
  record_max_ms: 86_400_000,
  record_min_ms: 0,
  record_network: false,
  record_network_options: {},
  record_sessions_percent: 0,
  recorder_src: null,
  recording_event_triggers: {},
  remote_settings_mode: "disabled",
  save_referrer: true,
  secure_cookie: false,
  skip_first_touch_marketing: false,
  stop_utm_persistence: false,
  store_google: true,
  targeting_src: null,
  test: false,
  track_links_timeout: 300,
  track_marketing: true,
  track_pageview: false,
  upgrade: false,
  verbose: false,
  visual_experiments: false,
  visual_experiments_hide_timeout_ms: 2000,
  xhr_headers: {},
});
